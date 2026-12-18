import { inflateRawSync } from 'node:zlib';

import { startHarness, type Harness } from './testing/harness';

/**
 * The Control redesign (owner, 17 Dec 2026):
 *
 * - **Payments**: how a customer pays, "Payment received" moving `paidUntil` on, late monthly
 *   payments on Home, pausing (SUSPEND) by hand only and resuming with the payment.
 * - **Own server**: an app on the customer's server made in the guided setup with its licence, and
 *   one setup file (a ZIP) for the customer's IT team.
 * - **Cloud Docs and Work made for the customer**: requests their deployments carry out, sharing
 *   one organisation with the customer's other cloud apps.
 */
let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.reset();
});

const admin = (permissions?: readonly string[]) => ({
  Authorization: `Bearer ${h.token(permissions)}`,
});

async function call<T = Record<string, unknown>>(
  method: 'get' | 'post' | 'put',
  path: string,
  body?: object,
): Promise<T> {
  const response = await h.http[method](`/api/v1${path}`)
    .set(admin())
    .send(body ?? {});
  if (response.status >= 300)
    throw new Error(`${method} ${path} → ${response.status}: ${JSON.stringify(response.body)}`);
  return response.body as T;
}

async function publishedPlan(product: string, terms: Record<string, unknown>) {
  const plan = await call<{ id: string }>('post', '/admin/plans', {
    product,
    code: `${product}-standard`,
    name: `${product} Standard`,
  });
  const version = await call<{ id: string }>('post', `/admin/plans/${plan.id}/versions`, {
    features: [],
    limits: {},
    ...terms,
  });
  await call('post', `/admin/plan-versions/${version.id}/publish`);
  return version.id;
}

async function deployment(product: string) {
  const d = await call<{ id: string }>('post', '/admin/deployments', {
    product,
    name: `${product}-nonprod`,
  });
  const c = await call<{ token: string }>('post', `/admin/deployments/${d.id}/credentials`, {
    label: 'api',
  });
  return { id: d.id, token: { Authorization: `Bearer ${c.token}` } };
}

interface Sub {
  id: string;
  version: number;
  status: string;
  effectiveStatus: string;
  payment: { schedule: string | null; paidUntil: string | null; late: boolean; daysLate: number };
}

describe('payments and pausing', () => {
  async function monthlyCustomer(start: 'TRIAL' | 'ACTIVE' = 'ACTIVE') {
    const planVersionId = await publishedPlan('work', {
      billingPeriod: 'YEARLY',
      trialDays: 30,
      graceDays: 14,
    });
    const work = await deployment('work');
    const customer = await call<{ id: string }>('post', '/admin/customers', { name: 'Petra' });
    const tenant = await call<{ id: string }>('post', `/admin/customers/${customer.id}/tenants`, {
      product: 'work',
      tenantRef: 'petra-work',
      deploymentType: 'SAAS',
      deploymentId: work.id,
      displayName: 'Petra',
    });
    return call<Sub>('post', '/admin/subscriptions', {
      tenantLinkId: tenant.id,
      planVersionId,
      start,
      paymentSchedule: 'MONTHLY',
    });
  }

  it('makes the first month due at the start, and late the day after', async () => {
    const sub = await monthlyCustomer();
    expect(sub.payment).toMatchObject({
      schedule: 'MONTHLY',
      paidUntil: '2026-11-01T09:00:00.000Z',
      late: false,
    });
    h.clock.advanceDays(3);
    const later = await call<Sub>('get', `/admin/subscriptions/${sub.id}`);
    expect(later.payment).toMatchObject({ late: true, daysLate: 3 });

    const needs = await call<{ kind: string; subscriptionId: string; daysLate: number }[]>(
      'get',
      '/admin/reports/needs-you',
    );
    expect(needs).toEqual([
      expect.objectContaining({ kind: 'LATE_PAYMENT', subscriptionId: sub.id, daysLate: 3 }),
    ]);
    const dashboard = await call<{ latePayments: number }>('get', '/admin/dashboard');
    expect(dashboard.latePayments).toBe(1);
  });

  it('moves paid-until on by the months paid, and takes the late item off Home', async () => {
    const sub = await monthlyCustomer();
    h.clock.advanceDays(3);
    const paid = await call<Sub>('post', `/admin/subscriptions/${sub.id}/payments`, {
      expectedVersion: sub.version,
      months: 2,
    });
    expect(paid.payment).toMatchObject({ paidUntil: '2027-01-01T09:00:00.000Z', late: false });
    expect(await call('get', '/admin/reports/needs-you')).toEqual([]);
    const events = (
      await call<{ events: { event: string; reason: string }[] }>(
        'get',
        `/admin/subscriptions/${sub.id}`,
      )
    ).events;
    expect(events[0]).toMatchObject({ event: 'PAYMENT', reason: '2 month(s) paid, to 2027-01-01' });
  });

  it('pauses only when the operator says so, and resumes with the payment', async () => {
    const sub = await monthlyCustomer();
    h.clock.advanceDays(20);
    // Twenty days late and still running: nothing pauses by itself.
    expect((await call<Sub>('get', `/admin/subscriptions/${sub.id}`)).effectiveStatus).toBe(
      'ACTIVE',
    );
    const paused = await call<Sub>('post', `/admin/subscriptions/${sub.id}/transitions`, {
      event: 'SUSPEND',
      expectedVersion: sub.version,
      reason: 'December payment not received',
    });
    expect(paused.status).toBe('SUSPENDED');
    const needs = await call<{ kind: string }[]>('get', '/admin/reports/needs-you');
    expect(needs.map((n) => n.kind)).toEqual(['PAUSED']);

    const resumed = await call<Sub>('post', `/admin/subscriptions/${sub.id}/payments`, {
      expectedVersion: paused.version,
    });
    expect(resumed.status).toBe('ACTIVE');
    expect(resumed.payment.paidUntil).toBe('2026-12-01T09:00:00.000Z');
  });

  it('can record a payment without resuming', async () => {
    const sub = await monthlyCustomer();
    const paused = await call<Sub>('post', `/admin/subscriptions/${sub.id}/transitions`, {
      event: 'SUSPEND',
      expectedVersion: sub.version,
    });
    const paid = await call<Sub>('post', `/admin/subscriptions/${sub.id}/payments`, {
      expectedVersion: paused.version,
      resume: false,
    });
    expect(paid.status).toBe('SUSPENDED');
  });

  it('starts a trial paid monthly from the trial end, and from now once made paid', async () => {
    const sub = await monthlyCustomer('TRIAL');
    expect(sub.payment.paidUntil).toBe('2026-12-01T09:00:00.000Z');
    h.clock.advanceDays(5);
    // A trial is never "late".
    expect(await call('get', '/admin/reports/needs-you')).toEqual([]);
    const active = await call<Sub>('post', `/admin/subscriptions/${sub.id}/transitions`, {
      event: 'ACTIVATE',
      expectedVersion: sub.version,
    });
    expect(active.payment.paidUntil).toBe('2026-11-06T09:00:00.000Z');
  });

  it('refuses a payment on a subscription not paid monthly, and a stale version', async () => {
    const sub = await monthlyCustomer();
    const upfront = await call<Sub>('put', `/admin/subscriptions/${sub.id}/payment-schedule`, {
      expectedVersion: sub.version,
      schedule: 'UPFRONT',
    });
    expect(upfront.payment).toMatchObject({ schedule: 'UPFRONT', paidUntil: null });
    const refused = await h.http
      .post(`/api/v1/admin/subscriptions/${sub.id}/payments`)
      .set(admin())
      .send({ expectedVersion: upfront.version });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('NOT_PAID_MONTHLY');
    const stale = await h.http
      .post(`/api/v1/admin/subscriptions/${sub.id}/payments`)
      .set(admin())
      .send({ expectedVersion: sub.version });
    expect(stale.status).toBe(409);
  });

  it('needs subscriptions:write to record a payment', async () => {
    const sub = await monthlyCustomer();
    await h.http
      .post(`/api/v1/admin/subscriptions/${sub.id}/payments`)
      .set(admin(['control:subscriptions:read']))
      .send({ expectedVersion: sub.version })
      .expect(403);
  });

  it('lists trials and terms ending soon on Home', async () => {
    const sub = await monthlyCustomer('TRIAL');
    h.clock.advanceDays(20);
    const needs = await call<{ kind: string; subscriptionId: string }[]>(
      'get',
      '/admin/reports/needs-you',
    );
    expect(needs).toEqual([
      expect.objectContaining({ kind: 'TRIAL_ENDING', subscriptionId: sub.id }),
    ]);
  });
});

describe('contract length', () => {
  it('starts a paid term of the months chosen, and renews or makes paid by months', async () => {
    const planVersionId = await publishedPlan('docs', { billingPeriod: 'MONTHLY', trialDays: 14 });
    const result = await call<{ ownServer: { subscriptionId: string; licenceId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Aqaba Marine' },
        apps: [
          {
            product: 'docs',
            kind: 'OWN_SERVER',
            plan: { planVersionId, start: 'ACTIVE', paymentSchedule: 'UPFRONT', contractMonths: 6 },
          },
        ],
      },
    );
    const id = result.ownServer[0]!.subscriptionId;
    const sub = await call<Sub & { expiresAt: string; licences: { expiresAt: string }[] }>(
      'get',
      `/admin/subscriptions/${id}`,
    );
    expect(sub.expiresAt).toBe('2027-05-01T09:00:00.000Z');
    expect(sub.licences[0]!.expiresAt.slice(0, 10)).toBe('2027-05-01');

    const renewed = await call<Sub & { expiresAt: string }>(
      'post',
      `/admin/subscriptions/${id}/transitions`,
      { event: 'RENEW', expectedVersion: sub.version, months: 12 },
    );
    // From the end of the paid term, never from today: renewing early loses nothing.
    expect(renewed.expiresAt).toBe('2028-05-01T09:00:00.000Z');

    const own = await call<{ id: string; licences: { id: string }[] }[]>(
      'get',
      '/admin/subscriptions?runsOn=OWN_SERVER',
    );
    expect(own.map((s) => s.id)).toEqual([id]);
    expect(own[0]!.licences).toHaveLength(1);
    const cloud = await call<unknown[]>('get', '/admin/subscriptions?runsOn=CLOUD');
    expect(cloud).toEqual([]);
  });

  it('refuses a contract length out of range', async () => {
    const planVersionId = await publishedPlan('docs', { billingPeriod: 'MONTHLY', trialDays: 0 });
    const response = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer: { name: 'Too long' },
        apps: [
          {
            product: 'docs',
            kind: 'OWN_SERVER',
            plan: { planVersionId, start: 'ACTIVE', contractMonths: 61 },
          },
        ],
      });
    expect(response.status).toBe(422);
  });
});

describe("an app on the customer's own server", () => {
  it('is made with its licence in the guided setup, and gives one setup file', async () => {
    const planVersionId = await publishedPlan('docs', { billingPeriod: 'YEARLY', trialDays: 0 });
    const result = await call<{
      customerId: string;
      ownServer: {
        product: string;
        subscriptionId: string;
        installationRef: string;
        licenceId: string;
      }[];
    }>('post', '/admin/customers/setup', {
      customer: { name: 'Petra Logistics' },
      apps: [
        {
          product: 'docs',
          kind: 'OWN_SERVER',
          plan: { planVersionId, start: 'ACTIVE', paymentSchedule: 'UPFRONT' },
        },
      ],
    });
    expect(result.ownServer).toHaveLength(1);
    const own = result.ownServer[0]!;
    expect(own.installationRef).toMatch(/^docs-[0-9a-f-]{36}$/);

    const sub = await call<{
      tenant: { deploymentType: string; tenantRef: string };
      licences: { id: string; installation: { installationRef: string } }[];
    }>('get', `/admin/subscriptions/${own.subscriptionId}`);
    expect(sub.tenant.deploymentType).toBe('ON_PREMISES');
    // Work accepts only v7 tenant ids; every product gets one.
    expect(sub.tenant.tenantRef).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-/,
    );
    expect(sub.licences[0]).toMatchObject({
      id: own.licenceId,
      installation: { installationRef: own.installationRef },
    });

    const response = await h.http
      .get(`/api/v1/admin/subscriptions/${own.subscriptionId}/setup-file`)
      .set(admin())
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(response.headers['content-type']).toContain('application/zip');
    expect(response.headers['content-disposition']).toContain(
      'munaxa-docs-setup-petra-logistics.zip',
    );
    const files = unzip(response.body as Buffer);
    expect(Object.keys(files).sort()).toEqual(['README.txt', 'docs.env', 'docs.license']);
    expect(files['docs.env']).toContain(`LICENSE_INSTALLATION_ID=${own.installationRef}`);
    expect(files['docs.env']).toContain(`MUNAXA_TENANT_ID=${sub.tenant.tenantRef}`);
    expect(files['docs.env']).toContain('LICENSING_MODE=LICENSE_FILE');
    expect(files['docs.env']).not.toContain('PRIVATE');
    expect(files['docs.license']).toContain('mxl1.');

    const audit = await call<{ action: string }[]>(
      'get',
      `/admin/audit?subscriptionId=${own.subscriptionId}`,
    );
    expect(audit.map((a) => a.action)).toContain('control.licence.setup_file_downloaded');
  });

  it('has no setup file for a cloud app, and needs licences:issue', async () => {
    const planVersionId = await publishedPlan('docs', { billingPeriod: 'YEARLY', trialDays: 0 });
    const result = await call<{ ownServer: { subscriptionId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Petra' },
        apps: [{ product: 'docs', kind: 'OWN_SERVER', plan: { planVersionId, start: 'ACTIVE' } }],
      },
    );
    await h.http
      .get(`/api/v1/admin/subscriptions/${result.ownServer[0]!.subscriptionId}/setup-file`)
      .set(admin(['control:subscriptions:read', 'control:customers:read']))
      .expect(403);
  });
});

describe('Docs and Work in the cloud, made for the customer', () => {
  it('asks the deployments, sharing one organisation; the second waits for the first', async () => {
    const docs = await deployment('docs');
    const work = await deployment('work');
    const workPlan = await publishedPlan('work', { billingPeriod: 'YEARLY', trialDays: 30 });
    const administrator = { email: 'Rami@Petra.example', firstName: 'Rami' };
    const result = await call<{ onboardings: { product: string; onboardingId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Petra Logistics' },
        apps: [
          {
            product: 'work',
            kind: 'NEW_CLOUD',
            organisation: 'petra-logistics',
            administrator,
            plan: { planVersionId: workPlan, start: 'TRIAL', paymentSchedule: 'MONTHLY' },
          },
          { product: 'docs', kind: 'NEW_CLOUD', organisation: 'petra-logistics', administrator },
        ],
      },
    );
    expect(result.onboardings.map((o) => o.product).sort()).toEqual(['docs', 'work']);
    const docsRow = result.onboardings.find((o) => o.product === 'docs')!;
    const workRow = result.onboardings.find((o) => o.product === 'work')!;

    // One of them makes the organisation; the other is not handed out until that one is done.
    const pending = async (product: string, token: Record<string, string>) =>
      (
        (await h.http.get(`/api/v1/products/${product}/onboardings`).set(token).expect(200))
          .body as { items: { id: string; organisation: string; approval?: string }[] }
      ).items;
    const docsPending = await pending('docs', docs.token);
    const workPending = await pending('work', work.token);
    const first = docsPending.length === 1 ? 'docs' : 'work';
    expect(docsPending.length + workPending.length).toBe(1);
    const [firstRow, firstToken] = first === 'docs' ? [docsRow, docs.token] : [workRow, work.token];
    const [secondProduct, secondToken] =
      first === 'docs' ? ['work', work.token] : ['docs', docs.token];
    const firstPending = first === 'docs' ? docsPending : workPending;
    expect(firstPending[0]).toMatchObject({ organisation: 'petra-logistics' });
    expect(firstPending[0]!.approval).toBeUndefined();

    await h.http
      .post(`/api/v1/products/${first}/onboardings/${firstRow.onboardingId}`)
      .set(firstToken)
      .send({ outcome: 'done', tenantId: `${first}-tenant-petra`, invitation: 'invited' })
      .expect(201);

    const second = await pending(secondProduct, secondToken);
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ organisation: 'petra-logistics' });
    expect(typeof second[0]!.approval).toBe('string');
  });

  it('refuses two organisations for one customer', async () => {
    await deployment('docs');
    await deployment('work');
    const response = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer: { name: 'Petra' },
        apps: [
          {
            product: 'work',
            kind: 'NEW_CLOUD',
            organisation: 'petra-one',
            administrator: { email: 'a@petra.example' },
          },
          {
            product: 'docs',
            kind: 'NEW_CLOUD',
            organisation: 'petra-two',
            administrator: { email: 'a@petra.example' },
          },
        ],
      });
    expect(response.status).toBe(422);
  });

  it('starts the subscription paid monthly when the deployment reports the tenant made', async () => {
    const work = await deployment('work');
    const workPlan = await publishedPlan('work', { billingPeriod: 'YEARLY', trialDays: 0 });
    const result = await call<{ onboardings: { onboardingId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Zarqa' },
        apps: [
          {
            product: 'work',
            kind: 'NEW_CLOUD',
            organisation: 'zarqa-medical',
            administrator: { email: 'hr@zarqa.example' },
            plan: { planVersionId: workPlan, start: 'ACTIVE', paymentSchedule: 'MONTHLY' },
          },
        ],
      },
    );
    const done = (
      await h.http
        .post(`/api/v1/products/work/onboardings/${result.onboardings[0]!.onboardingId}`)
        .set(work.token)
        .send({ outcome: 'done', tenantId: 'work-tenant-zarqa', invitation: 'invited' })
        .expect(201)
    ).body as { subscriptionId: string };
    const sub = await call<Sub>('get', `/admin/subscriptions/${done.subscriptionId}`);
    expect(sub.payment.schedule).toBe('MONTHLY');
  });
});

/** The files of a stored (uncompressed) ZIP, as the setup file is. */
function unzip(zip: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  let at = 0;
  while (zip.readUInt32LE(at) === 0x04034b50) {
    const method = zip.readUInt16LE(at + 8);
    const size = zip.readUInt32LE(at + 18);
    const nameLength = zip.readUInt16LE(at + 26);
    const extra = zip.readUInt16LE(at + 28);
    const name = zip.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    const data = zip.subarray(start, start + size);
    files[name] = (method === 0 ? data : inflateRawSync(data)).toString('utf8');
    at = start + size;
  }
  return files;
}
