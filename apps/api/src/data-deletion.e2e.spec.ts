import { DeletionsService } from './deletions/deletions.service';
import { MemoryMailer } from './deletions/mailer';
import { startHarness, type Harness } from './testing/harness';

/**
 * Customer data after cancelling (owner decision 20 Dec 2026; terms of use section 3):
 *
 * - a cancelled cloud app is scheduled for deletion 90 days after the cancellation, never sooner
 *   than 30 days from the day it is scheduled;
 * - the customer is emailed 30 and 7 days before;
 * - on the day, only the app's own deployment is handed the deletion, once, and reports it done;
 * - a new subscription before then stops it; after it was handed out, the tenant cannot be sold;
 * - an operator can hold it (law, legal claim) or bring it forward (the customer asked in writing);
 * - own-server apps are never scheduled.
 */
let h: Harness;
const mailer = new MemoryMailer();
const DAY = 86_400_000;

beforeAll(async () => {
  h = await startHarness({}, { mailer });
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.reset();
  mailer.sent.length = 0;
  mailer.failNext = 0;
});

const admin = (permissions?: readonly string[]) => ({
  Authorization: `Bearer ${h.token(permissions)}`,
});

async function call<T = Record<string, unknown>>(
  method: 'get' | 'post',
  path: string,
  body?: object,
  headers: Record<string, string> = admin(),
): Promise<T> {
  const response = await h.http[method](`/api/v1${path}`)
    .set(headers)
    .send(body ?? {});
  if (response.status >= 300)
    throw new Error(`${method} ${path} → ${response.status}: ${JSON.stringify(response.body)}`);
  return response.body as T;
}

async function deployment(product: string, name = `${product}-nonprod`) {
  const d = await call<{ id: string }>('post', '/admin/deployments', { product, name });
  const c = await call<{ token: string }>('post', `/admin/deployments/${d.id}/credentials`, {
    label: 'api',
  });
  return { id: d.id, token: { Authorization: `Bearer ${c.token}` } };
}

async function planVersion(product: string) {
  const created = await call<{ id: string }>('post', '/admin/plans', {
    product,
    code: `${product}-standard`,
    name: `${product} Standard`,
  });
  const version = await call<{ id: string }>('post', `/admin/plans/${created.id}/sell`, {
    features: [],
    limits: {},
    billingPeriod: 'YEARLY',
    trialDays: 0,
  });
  return version.id;
}

interface Subscription {
  id: string;
  version: number;
}

async function cloudCustomer(
  product = 'work',
  options: { contactEmail?: string; deploymentType?: 'SAAS' | 'ON_PREMISES' } = {},
) {
  const dep = await deployment(product);
  const versionId = await planVersion(product);
  const customer = await call<{ id: string }>('post', '/admin/customers', {
    name: 'Petra Trading',
    ...(options.contactEmail !== undefined && { contactEmail: options.contactEmail }),
  });
  const saas = (options.deploymentType ?? 'SAAS') === 'SAAS';
  const tenant = await call<{ id: string }>('post', `/admin/customers/${customer.id}/tenants`, {
    product,
    tenantRef: 'tenant-petra',
    deploymentType: saas ? 'SAAS' : 'ON_PREMISES',
    ...(saas && { deploymentId: dep.id }),
    displayName: 'Petra Trading',
  });
  const sub = await call<Subscription>('post', '/admin/subscriptions', {
    tenantLinkId: tenant.id,
    planVersionId: versionId,
    start: 'ACTIVE',
  });
  return { dep, versionId, customerId: customer.id, tenantLinkId: tenant.id, sub };
}

const cancel = (sub: Subscription) =>
  call<Subscription>('post', `/admin/subscriptions/${sub.id}/transitions`, {
    event: 'CANCEL',
    expectedVersion: sub.version,
    reason: 'customer left',
  });

interface Deletion {
  id: string;
  status: string;
  dueAt: string;
  hold: boolean;
  version: number;
  reminded30At: string | null;
  reminded7At: string | null;
  reminderFailure: string | null;
}
const deletions = async (status?: string) =>
  (
    await call<{ items: Deletion[] }>(
      'get',
      `/admin/deletions${status === undefined ? '' : `?status=${status}`}`,
    )
  ).items;

const sweep = () => h.app.get(DeletionsService).sweep();

describe('cancelling a cloud app', () => {
  it('schedules deletion 90 days later, reminds at 30 and 7 days, then hands it out once', async () => {
    const c = await cloudCustomer('work', { contactEmail: 'owner@petra.example' });
    const cancelledAt = h.clock.now();
    await cancel(c.sub);

    const [scheduled] = await deletions();
    expect(scheduled).toMatchObject({ status: 'SCHEDULED', hold: false });
    expect(new Date(scheduled!.dueAt).getTime()).toBe(cancelledAt.getTime() + 90 * DAY);

    // Nothing is handed out or sent before its time.
    await sweep();
    expect(mailer.sent).toHaveLength(0);
    expect(
      (await call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, c.dep.token))
        .items,
    ).toEqual([]);

    h.clock.advanceDays(61);
    await sweep();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe('owner@petra.example');
    expect(mailer.sent[0]!.subject).toContain('Munaxa Work');
    expect(mailer.sent[0]!.text).toContain('Munaxa Work');
    await sweep(); // idempotent
    expect(mailer.sent).toHaveLength(1);

    h.clock.advanceDays(22);
    await sweep();
    expect(mailer.sent).toHaveLength(2);
    const [reminded] = await deletions();
    expect(reminded!.reminded30At).not.toBeNull();
    expect(reminded!.reminded7At).not.toBeNull();

    h.clock.advanceDays(7);
    const due = await call<{ items: { id: string; tenantId: string }[] }>(
      'get',
      '/products/work/deletions',
      undefined,
      c.dep.token,
    );
    expect(due.items).toEqual([expect.objectContaining({ tenantId: 'tenant-petra' })]);
    expect((await deletions())[0]!.status).toBe('DELETING');

    // Handed out again until reported (a lost answer); a failure keeps it there.
    const again = await call<{ items: { id: string }[] }>(
      'get',
      '/products/work/deletions',
      undefined,
      c.dep.token,
    );
    expect(again.items.map((i) => i.id)).toEqual([due.items[0]!.id]);
    await call(
      'post',
      `/products/work/deletions/${due.items[0]!.id}`,
      { outcome: 'failed', reason: 'database busy' },
      c.dep.token,
    );
    const done = await call<Deletion>(
      'post',
      `/products/work/deletions/${due.items[0]!.id}`,
      { outcome: 'done' },
      c.dep.token,
    );
    expect(done.status).toBe('DONE');
    expect(
      (await call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, c.dep.token))
        .items,
    ).toEqual([]);

    // The tenant has nothing left: it cannot be sold again.
    const resold = await h.http
      .post('/api/v1/admin/subscriptions')
      .set(admin())
      .send({ tenantLinkId: c.tenantLinkId, planVersionId: c.versionId, start: 'ACTIVE' });
    expect(resold.status).toBe(409);
    expect(resold.body.code).toBe('TENANT_DATA_DELETED');
  });

  it('is never handed to another deployment or another product', async () => {
    const c = await cloudCustomer('work');
    const other = await deployment('work', 'work-prod');
    const docs = await deployment('docs');
    await cancel(c.sub);
    h.clock.advanceDays(91);
    expect(
      (await call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, other.token))
        .items,
    ).toEqual([]);
    await h.http.get('/api/v1/products/work/deletions').set(docs.token).expect(404);
    const [row] = await deletions();
    await h.http
      .post(`/api/v1/products/work/deletions/${row!.id}`)
      .set(other.token)
      .send({ outcome: 'done' })
      .expect(404);
    expect((await deletions())[0]!.status).toBe('SCHEDULED');
  });

  it('stops when the customer subscribes again in time, and starts over after a new cancellation', async () => {
    const c = await cloudCustomer('docs');
    await cancel(c.sub);
    h.clock.advanceDays(40);
    const back = await call<Subscription>('post', '/admin/subscriptions', {
      tenantLinkId: c.tenantLinkId,
      planVersionId: c.versionId,
      start: 'ACTIVE',
    });
    expect((await deletions())[0]!.status).toBe('STOPPED');
    h.clock.advanceDays(60);
    expect(
      (await call<{ items: unknown[] }>('get', '/products/docs/deletions', undefined, c.dep.token))
        .items,
    ).toEqual([]);

    const again = h.clock.now();
    await cancel(back);
    const [row] = await deletions();
    expect(row!.status).toBe('SCHEDULED');
    expect(new Date(row!.dueAt).getTime()).toBe(again.getTime() + 90 * DAY);
  });

  it('never schedules an own-server app', async () => {
    const c = await cloudCustomer('work', { deploymentType: 'ON_PREMISES' });
    await cancel(c.sub);
    await sweep();
    expect(await deletions()).toEqual([]);
  });

  it('gives at least 30 days to tenants cancelled before this rule existed', async () => {
    const c = await cloudCustomer('school');
    // Cancelled long ago, with no schedule (as before this feature): the sweep schedules it.
    await cancel(c.sub);
    await h.owner.$executeRawUnsafe('TRUNCATE tenant_deletion');
    await h.owner.$executeRawUnsafe(
      `UPDATE subscription SET cancelled_at = now() - interval '200 days' WHERE id = '${c.sub.id}'`,
    );
    const result = await sweep();
    expect(result.scheduled).toBe(1);
    const [row] = await deletions();
    expect(new Date(row!.dueAt).getTime()).toBe(h.clock.now().getTime() + 30 * DAY);
  });
});

describe('reminders', () => {
  it('records why a reminder could not be sent, and sends it on a later sweep', async () => {
    const c = await cloudCustomer('work');
    await cancel(c.sub);
    h.clock.advanceDays(61);
    await sweep();
    const [noAddress] = await deletions();
    expect(noAddress!.reminderFailure).toBe('the customer has no contact email');
    expect(noAddress!.reminded30At).toBeNull();

    await h.owner.$executeRawUnsafe(
      `UPDATE customer SET contact_email = 'hr@petra.example' WHERE id = '${c.customerId}'`,
    );
    mailer.failNext = 1;
    await sweep();
    expect((await deletions())[0]!.reminderFailure).toBe('simulated failure');
    await sweep();
    const [sent] = await deletions();
    expect(sent!.reminded30At).not.toBeNull();
    expect(sent!.reminderFailure).toBeNull();
    expect(mailer.sent.map((m) => m.to)).toEqual(['hr@petra.example']);
  });
});

describe('operators', () => {
  it('can hold the data past its date, and release it', async () => {
    const c = await cloudCustomer('work', { contactEmail: 'owner@petra.example' });
    await cancel(c.sub);
    const [row] = await deletions();
    const held = await call<Deletion>('post', `/admin/deletions/${row!.id}/hold`, {
      reason: 'open labour claim',
      expectedVersion: row!.version,
    });
    expect(held.hold).toBe(true);
    h.clock.advanceDays(120);
    expect(
      (await call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, c.dep.token))
        .items,
    ).toEqual([]);
    // Held data is not brought forward either.
    await h.http
      .post(`/api/v1/admin/deletions/${row!.id}/delete-now`)
      .set(admin())
      .send({ reason: 'customer asked', expectedVersion: held.version })
      .expect(409);
    await call('post', `/admin/deletions/${row!.id}/release`, { expectedVersion: held.version });
    // Told first (the 7-day notice, sent now that it is released), then 7 days later handed out.
    await sweep();
    expect((await deletions())[0]!.reminded7At).not.toBeNull();
    expect(
      (await call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, c.dep.token))
        .items,
    ).toEqual([]);
    h.clock.advanceDays(7);
    expect(
      (await call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, c.dep.token))
        .items,
    ).toHaveLength(1);
  });

  it('brings the deletion forward 48 hours, emails the customer, and can be undone meanwhile', async () => {
    const c = await cloudCustomer('docs', { contactEmail: 'owner@petra.example' });
    await cancel(c.sub);
    const [row] = await deletions();
    await h.http
      .post(`/api/v1/admin/deletions/${row!.id}/delete-now`)
      .set(admin(['control:customers:read', 'control:subscriptions:write']))
      .send({ reason: 'letter of 20 Dec', expectedVersion: row!.version })
      .expect(403);
    const early = await call<Deletion & { previousDueAt: string | null }>(
      'post',
      `/admin/deletions/${row!.id}/delete-now`,
      { reason: 'letter of 20 Dec', expectedVersion: row!.version },
    );
    expect(new Date(early.dueAt).getTime()).toBe(h.clock.now().getTime() + 2 * DAY);
    expect(early.previousDueAt).toBe(row!.dueAt);
    expect(early.reminded7At).not.toBeNull();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toContain('as you asked');

    // Nothing for the deployment inside the 48 hours; undone, the old date is back.
    const pending = () =>
      call<{ items: unknown[] }>('get', '/products/docs/deletions', undefined, c.dep.token);
    expect((await pending()).items).toEqual([]);
    const undone = await call<Deletion>('post', `/admin/deletions/${row!.id}/undo-delete-now`, {
      expectedVersion: early.version,
    });
    expect(undone.dueAt).toBe(row!.dueAt);
    h.clock.advanceDays(3);
    expect((await pending()).items).toEqual([]);

    // Asked again: handed out once the 48 hours are over.
    await call('post', `/admin/deletions/${row!.id}/delete-now`, {
      reason: 'letter of 20 Dec',
      expectedVersion: undone.version,
    });
    h.clock.advanceDays(2);
    expect((await pending()).items).toHaveLength(1);
    const audit = await h.owner.auditEvent.findMany({
      where: { action: { startsWith: 'control.data_deletion' } },
      orderBy: { id: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'control.data_deletion.scheduled',
      'control.data_deletion.brought_forward',
      'control.data_deletion.reminded',
      'control.data_deletion.early_undone',
      'control.data_deletion.brought_forward',
      'control.data_deletion.reminded',
      'control.data_deletion.handed_out',
    ]);
  });

  it('hands nothing out until the customer was told, by email or as an operator records', async () => {
    const c = await cloudCustomer('work');
    await cancel(c.sub);
    h.clock.advanceDays(120);
    await sweep();
    const pending = () =>
      call<{ items: unknown[] }>('get', '/products/work/deletions', undefined, c.dep.token);
    expect((await pending()).items).toEqual([]);
    const [row] = await deletions();
    expect(row!.reminderFailure).toBe('the customer has no contact email');

    const told = await call<Deletion & { toldAt: string | null }>(
      'post',
      `/admin/deletions/${row!.id}/told`,
      { how: 'phoned the owner on 20 Dec', expectedVersion: row!.version },
    );
    expect(told.toldAt).not.toBeNull();
    expect(new Date(told.dueAt).getTime()).toBe(h.clock.now().getTime() + 7 * DAY);
    expect((await pending()).items).toEqual([]);
    h.clock.advanceDays(7);
    expect((await pending()).items).toHaveLength(1);
  });

  it('signs a deletion approval for an organisation Control set up, and records what Identity did', async () => {
    const c = await cloudCustomer('work', { contactEmail: 'owner@petra.example' });
    // As if "New customer" had set the tenant up, with its Identity organisation.
    await h.owner.$executeRawUnsafe(
      `INSERT INTO tenant_onboarding (id, customer_id, product, deployment_id, tenant_slug,
         display_name, organisation, status, tenant_link_id, created_by, updated_at, completed_at)
       SELECT gen_random_uuid(), customer_id, product, deployment_id, 'petra', display_name,
         'petra-trading', 'DONE', id, 'test', now(), now()
         FROM tenant_link WHERE id = '${c.tenantLinkId}'`,
    );
    await cancel(c.sub);
    h.clock.advanceDays(83);
    await sweep();
    h.clock.advanceDays(7);
    const due = await call<{ items: { id: string; approval?: string }[] }>(
      'get',
      '/products/work/deletions',
      undefined,
      c.dep.token,
    );
    const approval = due.items[0]!.approval!;
    const claims = JSON.parse(
      Buffer.from(approval.split('.')[1]!, 'base64url').toString(),
    ) as Record<string, unknown>;
    expect(claims).toMatchObject({
      typ: 'munaxa-organisation-deletion',
      iss: 'munaxa-control',
      aud: 'munaxa-identity',
      org: 'petra-trading',
      product: 'work',
      jti: due.items[0]!.id,
    });
    expect((claims['exp'] as number) - (claims['iat'] as number)).toBe(3_600);

    const done = await call<Deletion & { organisationResult: string | null }>(
      'post',
      `/products/work/deletions/${due.items[0]!.id}`,
      { outcome: 'done', organisation: 'left' },
      c.dep.token,
    );
    expect(done.organisationResult).toBe('left');
  });

  it('cannot be reached by a product credential', async () => {
    const c = await cloudCustomer('work');
    await h.http.get('/api/v1/admin/deletions').set(c.dep.token).expect(401);
  });
});
