import { startHarness, type Harness } from './testing/harness';

/**
 * The simpler Control website (owner, 20 Dec 2026):
 *
 * - **Customers list**: each customer with its apps and how each stands, the chips (late, trial,
 *   ending, paused, own server, closed) and how many match each.
 * - **Plans**: "Save and sell" puts new terms on sale in one step and stops selling the old ones;
 *   "Stop selling" takes a plan off sale. Customers keep what they bought.
 * - **Add an app**: Docs or Work added to an existing customer is made in the Munaxa cloud and joins
 *   the organisation Control already made for that customer, never another customer's.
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

async function plan(product: string, terms: Record<string, unknown>) {
  const created = await call<{ id: string }>('post', '/admin/plans', {
    product,
    code: `${product}-standard`,
    name: `${product} Standard`,
  });
  const version = await call<{ id: string }>('post', `/admin/plans/${created.id}/sell`, {
    features: [],
    limits: {},
    ...terms,
  });
  return { planId: created.id, versionId: version.id };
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

interface ListedCustomer {
  name: string;
  apps: {
    product: string;
    where: string;
    subscription: { status: string; late: boolean } | null;
  }[];
}
interface CustomerList {
  items: ListedCustomer[];
  total: number;
  counts: Record<string, number>;
}

describe('the Customers list', () => {
  it('shows each app and how it stands, with a count for every chip', async () => {
    const yearly = await plan('work', { billingPeriod: 'YEARLY', trialDays: 30 });
    const docsPlan = await plan('docs', { billingPeriod: 'YEARLY', trialDays: 0 });
    // A trial in the cloud is not possible without a deployment, so own-server apps stand in.
    await call('post', '/admin/customers/setup', {
      customer: { name: 'Aqaba Marine' },
      apps: [
        {
          product: 'docs',
          kind: 'OWN_SERVER',
          plan: { planVersionId: docsPlan.versionId, start: 'ACTIVE', contractMonths: 1 },
        },
      ],
    });
    await call('post', '/admin/customers/setup', {
      customer: { name: 'Zarqa Medical' },
      apps: [
        {
          product: 'work',
          kind: 'OWN_SERVER',
          plan: { planVersionId: yearly.versionId, start: 'TRIAL' },
        },
      ],
    });
    const closed = await call<{ id: string; version: number }>('post', '/admin/customers', {
      name: 'Old Customer',
    });
    await h.http
      .patch(`/api/v1/admin/customers/${closed.id}`)
      .set(admin())
      .send({ expectedVersion: closed.version, status: 'CLOSED' })
      .expect(200);

    const all = await call<CustomerList>('get', '/admin/customers?status=ACTIVE');
    expect(all.items.map((c) => c.name)).toEqual(['Aqaba Marine', 'Zarqa Medical']);
    expect(all.items[0]!.apps).toMatchObject([
      { product: 'docs', where: 'OWN_SERVER', subscription: { status: 'ACTIVE', late: false } },
    ]);
    expect(all.items[1]!.apps[0]!.subscription?.status).toBe('TRIAL');
    expect(all.counts).toMatchObject({
      active: 2,
      trial: 1,
      ending: 1,
      'own-server': 2,
      paused: 0,
      late: 0,
      closed: 1,
    });

    const trial = await call<CustomerList>('get', '/admin/customers?show=trial');
    expect(trial.items.map((c) => c.name)).toEqual(['Zarqa Medical']);
    const ending = await call<CustomerList>('get', '/admin/customers?show=ending');
    expect(ending.items.map((c) => c.name)).toEqual(['Aqaba Marine']);
    const gone = await call<CustomerList>('get', '/admin/customers?show=closed');
    expect(gone.items.map((c) => c.name)).toEqual(['Old Customer']);
    await h.http.get('/api/v1/admin/customers?show=everything').set(admin()).expect(422);
  });
});

describe('Save and sell', () => {
  it('puts new terms on sale and stops selling the old, keeping what customers bought', async () => {
    const first = await plan('work', {
      billingPeriod: 'YEARLY',
      priceMinor: 149_000,
      currency: 'JOD',
    });
    const bought = await call<{ ownServer: { subscriptionId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Petra' },
        apps: [
          {
            product: 'work',
            kind: 'OWN_SERVER',
            plan: { planVersionId: first.versionId, start: 'ACTIVE', contractMonths: 12 },
          },
        ],
      },
    );
    const second = await call<{ id: string; version: number; state: string }>(
      'post',
      `/admin/plans/${first.planId}/sell`,
      { features: [], limits: {}, billingPeriod: 'YEARLY', priceMinor: 159_000, currency: 'JOD' },
    );
    expect(second).toMatchObject({ version: 2, state: 'PUBLISHED' });
    const after = await call<{ versions: { id: string; state: string }[] }>(
      'get',
      `/admin/plans/${first.planId}`,
    );
    expect(after.versions.find((v) => v.id === first.versionId)?.state).toBe('RETIRED');
    const sub = await call<{ planVersion: { id: string } }>(
      'get',
      `/admin/subscriptions/${bought.ownServer[0]!.subscriptionId}`,
    );
    expect(sub.planVersion.id).toBe(first.versionId);

    await call('post', `/admin/plans/${first.planId}/stop-selling`);
    const off = await call<{ versions: { state: string }[] }>(
      'get',
      `/admin/plans/${first.planId}`,
    );
    expect(off.versions.every((v) => v.state === 'RETIRED')).toBe(true);
    const again = await h.http
      .post(`/api/v1/admin/plans/${first.planId}/stop-selling`)
      .set(admin())
      .send({});
    expect(again.status).toBe(409);
  });

  it('needs catalogue:write', async () => {
    const p = await plan('docs', { billingPeriod: 'YEARLY' });
    await h.http
      .post(`/api/v1/admin/plans/${p.planId}/sell`)
      .set(admin(['control:catalogue:read']))
      .send({ features: [], limits: {} })
      .expect(403);
  });
});

describe('Add an app to a customer, made in the cloud', () => {
  async function customerWithWork(name: string, organisation: string) {
    const work = await deployment('work');
    const result = await call<{ customerId: string; onboardings: { onboardingId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name },
        apps: [
          {
            product: 'work',
            kind: 'NEW_CLOUD',
            organisation,
            administrator: { email: `admin@${organisation}.example` },
          },
        ],
      },
    );
    await h.http
      .post(`/api/v1/products/work/onboardings/${result.onboardings[0]!.onboardingId}`)
      .set(work.token)
      .send({ outcome: 'done', tenantId: `work-${organisation}`, invitation: 'invited' })
      .expect(201);
    return result.customerId;
  }

  it("joins the organisation Control made for the customer, with Control's approval", async () => {
    const docs = await deployment('docs');
    const customerId = await customerWithWork('Petra', 'petra-logistics');
    const added = await call<{ onboardings: unknown[] }>(
      'post',
      `/admin/customers/${customerId}/apps`,
      {
        apps: [
          {
            product: 'docs',
            kind: 'NEW_CLOUD',
            organisation: 'petra-logistics',
            existingOrganisation: true,
            administrator: { email: 'admin@petra-logistics.example' },
          },
        ],
      },
    );
    expect(added.onboardings).toHaveLength(1);
    const pending = (
      (await h.http.get('/api/v1/products/docs/onboardings').set(docs.token).expect(200)).body as {
        items: { organisation: string; approval?: string }[];
      }
    ).items;
    expect(pending).toHaveLength(1);
    expect(pending[0]!.organisation).toBe('petra-logistics');
    expect(typeof pending[0]!.approval).toBe('string');
  });

  it("refuses another customer's organisation, or one the customer does not have", async () => {
    await deployment('docs');
    await customerWithWork('Petra', 'petra-logistics');
    const other = await call<{ id: string }>('post', '/admin/customers', { name: 'Madaba' });
    for (const organisation of ['petra-logistics', 'madaba-foods']) {
      const response = await h.http
        .post(`/api/v1/admin/customers/${other.id}/apps`)
        .set(admin())
        .send({
          apps: [
            {
              product: 'docs',
              kind: 'NEW_CLOUD',
              organisation,
              existingOrganisation: true,
              administrator: { email: 'admin@madaba.example' },
            },
          ],
        });
      expect(response.status).toBe(422);
    }
  });
});

describe('security review of control#35', () => {
  it('L-1: a cloud setup still running keeps the terms it was sold, after Save and sell or Stop selling', async () => {
    const work = await deployment('work');
    const terms = await plan('work', {
      billingPeriod: 'YEARLY',
      priceMinor: 149_000,
      currency: 'JOD',
    });
    const asked = await call<{ customerId: string; onboardings: { onboardingId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Petra' },
        apps: [
          {
            product: 'work',
            kind: 'NEW_CLOUD',
            organisation: 'petra-logistics',
            administrator: { email: 'admin@petra.example' },
            plan: { planVersionId: terms.versionId, start: 'ACTIVE', contractMonths: 12 },
          },
        ],
      },
    );
    // The plan changes, then goes off sale, while the cloud space is being made.
    await call('post', `/admin/plans/${terms.planId}/sell`, {
      features: [],
      limits: {},
      billingPeriod: 'YEARLY',
      priceMinor: 159_000,
      currency: 'JOD',
    });
    await call('post', `/admin/plans/${terms.planId}/stop-selling`);
    await h.http
      .post(`/api/v1/products/work/onboardings/${asked.onboardings[0]!.onboardingId}`)
      .set(work.token)
      .send({ outcome: 'done', tenantId: 'work-petra', invitation: 'invited' })
      .expect(201);
    const row = await h.owner.tenantOnboarding.findUniqueOrThrow({
      where: { id: asked.onboardings[0]!.onboardingId },
    });
    expect(row.status).toBe('DONE');
    const sub = await h.owner.subscription.findUniqueOrThrow({
      where: { id: row.subscriptionId! },
    });
    expect(sub.planVersionId).toBe(terms.versionId);
    // Selling those terms anew is still refused.
    const refused = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer: { name: 'Madaba Two' },
        apps: [
          {
            product: 'work',
            kind: 'OWN_SERVER',
            plan: { planVersionId: terms.versionId, start: 'ACTIVE' },
          },
        ],
      });
    expect(refused.status).toBe(409);
  });

  it("L-2: a new organisation another customer's apps already use is refused before it is asked for", async () => {
    const work = await deployment('work');
    await deployment('docs');
    const petra = await call<{ customerId: string; onboardings: { onboardingId: string }[] }>(
      'post',
      '/admin/customers/setup',
      {
        customer: { name: 'Petra' },
        apps: [
          {
            product: 'work',
            kind: 'NEW_CLOUD',
            organisation: 'petra-logistics',
            administrator: { email: 'admin@petra.example' },
          },
        ],
      },
    );
    await h.http
      .post(`/api/v1/products/work/onboardings/${petra.onboardings[0]!.onboardingId}`)
      .set(work.token)
      .send({ outcome: 'done', tenantId: 'work-petra', invitation: 'invited' })
      .expect(201);
    const stranger = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer: { name: 'Madaba' },
        apps: [
          {
            product: 'docs',
            kind: 'NEW_CLOUD',
            organisation: 'petra-logistics',
            administrator: { email: 'admin@madaba.example' },
          },
        ],
      });
    expect(stranger.status).toBe(409);
    expect(stranger.body.code).toBe('ORGANISATION_OF_ANOTHER_CUSTOMER');
    // Nothing was held: the real owner still adds Docs to its own organisation.
    await call('post', `/admin/customers/${petra.customerId}/apps`, {
      apps: [
        {
          product: 'docs',
          kind: 'NEW_CLOUD',
          organisation: 'petra-logistics',
          existingOrganisation: true,
          administrator: { email: 'admin@petra.example' },
        },
      ],
    });
  });
});
