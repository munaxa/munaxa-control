import { startHarness, type Harness } from './testing/harness';

/**
 * The guided "New customer" flow (`customers/customer-setup.service.ts`): the customer, the Docs or
 * Work organisation the product reported, a new school, and a subscription for each, in one call
 * and one transaction.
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

async function post<T = Record<string, unknown>>(path: string, body: object): Promise<T> {
  const response = await h.http.post(`/api/v1${path}`).set(admin()).send(body);
  if (response.status >= 300)
    throw new Error(`POST ${path} → ${response.status}: ${JSON.stringify(response.body)}`);
  return response.body as T;
}

async function publishedPlan(product: string, terms: Record<string, unknown>) {
  const plan = await post<{ id: string }>('/admin/plans', {
    product,
    code: `${product}-standard`,
    name: `${product} Standard`,
  });
  const version = await post<{ id: string }>(`/admin/plans/${plan.id}/versions`, {
    features: [],
    limits: {},
    ...terms,
  });
  await post(`/admin/plan-versions/${version.id}/publish`, {});
  return version.id;
}

/** Docs, Work and School deployments; Docs and Work each reported an organisation; a plan each. */
async function world() {
  const deployment = async (product: string) => {
    const d = await post<{ id: string }>('/admin/deployments', {
      product,
      name: `${product}-nonprod`,
    });
    const c = await post<{ token: string }>(`/admin/deployments/${d.id}/credentials`, {
      label: 'api',
    });
    return { id: d.id, token: { Authorization: `Bearer ${c.token}` } };
  };
  const docs = await deployment('docs');
  const work = await deployment('work');
  const school = await deployment('school');
  const report = async (
    product: string,
    token: Record<string, string>,
    tenant: string,
    label?: string,
  ) => {
    await h.http
      .get(`/api/v1/products/${product}/tenants/${tenant}/entitlements`)
      .set({ ...token, ...(label !== undefined && { 'munaxa-tenant-label': label }) })
      .expect(404);
  };
  await report('docs', docs.token, 'docs-tenant-1', 'al-noor');
  await report('work', work.token, 'work-tenant-1');
  // A sighting is recorded beside the answer, not before it: wait for both.
  let sightings: { id: string; product: string }[] = [];
  for (let attempt = 0; attempt < 50 && sightings.length < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 50));
    sightings = (await h.http.get('/api/v1/admin/tenant-sightings').set(admin()).expect(200))
      .body as { id: string; product: string }[];
  }
  const sighting = (product: string) => sightings.find((s) => s.product === product)!.id;
  return {
    docs,
    work,
    school,
    docsSighting: sighting('docs'),
    workSighting: sighting('work'),
    docsPlan: await publishedPlan('docs', { billingPeriod: 'MONTHLY', trialDays: 14 }),
    workPlan: await publishedPlan('work', { billingPeriod: 'YEARLY', trialDays: 0 }),
    schoolPlan: await publishedPlan('school', { billingPeriod: 'YEARLY', trialDays: 30 }),
  };
}

const customer = { name: 'Al Noor Group', country: 'JO', contactEmail: 'office@al-noor.example' };

describe('the guided new customer', () => {
  it('makes the customer, links Docs and Work by their reported organisation, asks for the school, and starts every subscription', async () => {
    const w = await world();
    const response = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer,
        apps: [
          {
            product: 'school',
            tenant: { slug: 'al-noor', name: 'Al Noor School' },
            organisation: 'al-noor',
            existingOrganisation: true,
            administrator: { email: 'principal@al-noor.example' },
            plan: { planVersionId: w.schoolPlan, start: 'TRIAL' },
          },
          {
            product: 'docs',
            sightingId: w.docsSighting,
            plan: { planVersionId: w.docsPlan, start: 'TRIAL' },
          },
          {
            product: 'work',
            sightingId: w.workSighting,
            plan: { planVersionId: w.workPlan, start: 'ACTIVE' },
          },
        ],
      })
      .expect(201);

    const detail = await h.http
      .get(`/api/v1/admin/customers/${response.body.customerId}`)
      .set(admin())
      .expect(200);
    expect(detail.body.name).toBe('Al Noor Group');
    type Linked = {
      product: string;
      tenantRef: string;
      displayName: string;
      subscriptions: { status: string }[];
    };
    const byProduct = Object.fromEntries(
      (detail.body.tenants as Linked[]).map((t) => [t.product, t]),
    );
    // Picked, not typed: the identifier is the one the product reported, the name its label.
    expect(byProduct['docs']).toMatchObject({ tenantRef: 'docs-tenant-1', displayName: 'al-noor' });
    expect(byProduct['docs']!.subscriptions.map((s) => s.status)).toEqual(['TRIAL']);
    // Work reported no name for it: it is shown by the customer's name, not its identifier.
    expect(byProduct['work']).toMatchObject({
      tenantRef: 'work-tenant-1',
      displayName: 'Al Noor Group',
    });
    expect(byProduct['work']!.subscriptions.map((s) => s.status)).toEqual(['ACTIVE']);

    // The school: asked for, joining the customer's organisation the Docs link allows, with its plan.
    const pending = await h.http.get('/api/v1/products/school/onboardings').set(w.school.token);
    expect(pending.body.items).toHaveLength(1);
    expect(pending.body.items[0]).toMatchObject({ organisation: 'al-noor' });
    expect(typeof pending.body.items[0].approval).toBe('string');

    // Linked tenants are no longer offered.
    const left = await h.http.get('/api/v1/admin/tenant-sightings').set(admin()).expect(200);
    expect(left.body).toEqual([]);

    // Each step audited as when done by hand.
    const audit = await h.http
      .get(`/api/v1/admin/audit?customerId=${response.body.customerId}`)
      .set(admin())
      .expect(200);
    const actions = (audit.body.items ?? audit.body).map((e: { action: string }) => e.action);
    expect([...actions].sort()).toEqual([
      'control.onboarding.requested',
      'licensing.customer.created',
      'licensing.customer.tenant_linked',
      'licensing.customer.tenant_linked',
      'licensing.subscription.created',
      'licensing.subscription.created',
    ]);
  });

  it('makes nothing at all when any step is refused', async () => {
    const w = await world();
    // Work's plan has no trial: the whole setup is refused, so neither the customer nor Docs exist.
    const refused = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer,
        apps: [
          { product: 'docs', sightingId: w.docsSighting },
          {
            product: 'work',
            sightingId: w.workSighting,
            plan: { planVersionId: w.workPlan, start: 'TRIAL' },
          },
        ],
      })
      .expect(422);
    expect(refused.body.code).toBe('VALIDATION_FAILED');
    const customers = await h.http.get('/api/v1/admin/customers').set(admin()).expect(200);
    expect(customers.body.total).toBe(0);
    const left = await h.http.get('/api/v1/admin/tenant-sightings').set(admin()).expect(200);
    expect(left.body).toHaveLength(2);
  });

  it('refuses a school joining an organisation when the customer has no Docs or Work', async () => {
    const w = await world();
    const refused = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer,
        apps: [
          {
            product: 'school',
            tenant: { slug: 'al-noor', name: 'Al Noor School' },
            organisation: 'al-noor',
            existingOrganisation: true,
            administrator: { email: 'principal@al-noor.example' },
            plan: { planVersionId: w.schoolPlan, start: 'TRIAL' },
          },
        ],
      })
      .expect(422);
    expect(refused.body.code).toBe('VALIDATION_FAILED');
    expect((await h.http.get('/api/v1/admin/customers').set(admin())).body.total).toBe(0);
  });

  it("joins only the customer's own reported organisation, never another customer's", async () => {
    const w = await world();
    const school = (organisation: string) => ({
      product: 'school',
      tenant: { slug: `school-${organisation}`, name: 'A School' },
      organisation,
      existingOrganisation: true,
      administrator: { email: 'principal@school.example' },
    });
    // Not the name Docs reported for the organisation it links: refused, nothing made.
    const wrong = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({ customer, apps: [{ product: 'docs', sightingId: w.docsSighting }, school('acme')] })
      .expect(422);
    expect(wrong.body.detail).toContain('al-noor');
    expect((await h.http.get('/api/v1/admin/customers').set(admin())).body.total).toBe(0);

    // Another customer holds a Docs organisation reported as "al-noor"; a second Docs tenant
    // reports the same name. Joining it is refused for the second customer.
    const other = await post<{ id: string }>('/admin/customers', { name: 'Other' });
    await post(`/admin/customers/${other.id}/apps`, {
      apps: [{ product: 'docs', sightingId: w.docsSighting }],
    });
    await h.http
      .get('/api/v1/products/docs/tenants/docs-tenant-2/entitlements')
      .set({ ...w.docs.token, 'munaxa-tenant-label': 'al-noor' })
      .expect(404);
    let second: { id: string; tenantRef: string }[] = [];
    for (let attempt = 0; attempt < 50 && second.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      second = (
        (await h.http.get('/api/v1/admin/tenant-sightings?product=docs').set(admin())).body as {
          id: string;
          tenantRef: string;
        }[]
      ).filter((s) => s.tenantRef === 'docs-tenant-2');
    }
    const taken = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({ customer, apps: [{ product: 'docs', sightingId: second[0]!.id }, school('al-noor')] })
      .expect(409);
    expect(taken.body.code).toBe('ORGANISATION_OF_ANOTHER_CUSTOMER');

    // Another customer's app named "petra" (linked by entered identifier, no sighting): refused too.
    const petra = await post<{ id: string }>('/admin/customers', { name: 'Petra' });
    await post(`/admin/customers/${petra.id}/tenants`, {
      product: 'docs',
      tenantRef: 'docs-tenant-9',
      deploymentType: 'SAAS',
      deploymentId: w.docs.id,
      displayName: 'Petra',
    });
    await h.http
      .get('/api/v1/products/docs/tenants/docs-tenant-3/entitlements')
      .set({ ...w.docs.token, 'munaxa-tenant-label': 'Petra' })
      .expect(404);
    let third: { id: string; tenantRef: string }[] = [];
    for (let attempt = 0; attempt < 50 && third.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      third = (
        (await h.http.get('/api/v1/admin/tenant-sightings?product=docs').set(admin())).body as {
          id: string;
          tenantRef: string;
        }[]
      ).filter((s) => s.tenantRef === 'docs-tenant-3');
    }
    const named = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({ customer, apps: [{ product: 'docs', sightingId: third[0]!.id }, school('petra')] })
      .expect(409);
    expect(named.body.code).toBe('ORGANISATION_OF_ANOTHER_CUSTOMER');

    // The customer page shows each app's reported name.
    const detail = await h.http.get(`/api/v1/admin/customers/${other.id}`).set(admin());
    expect(detail.body.tenants[0].reportedLabel).toBe('al-noor');
  });

  it('adds apps to an existing customer, and refuses an organisation already taken', async () => {
    const w = await world();
    const created = await post<{ id: string }>('/admin/customers', { name: 'Petra' });
    const added = await h.http
      .post(`/api/v1/admin/customers/${created.id}/apps`)
      .set(admin())
      .send({ apps: [{ product: 'docs', sightingId: w.docsSighting, displayName: 'Petra Docs' }] })
      .expect(201);
    expect(added.body.tenants).toEqual([
      { product: 'docs', tenantLinkId: expect.any(String), subscriptionId: null },
    ]);
    const other = await post<{ id: string }>('/admin/customers', { name: 'Someone else' });
    const taken = await h.http
      .post(`/api/v1/admin/customers/${other.id}/apps`)
      .set(admin())
      .send({ apps: [{ product: 'docs', sightingId: w.docsSighting }] })
      .expect(409);
    expect(taken.body).toMatchObject({
      code: 'DUPLICATE',
      detail: 'That organisation already belongs to another customer.',
    });
  });

  it('refuses the same app twice, a sighting of another product, and too little permission', async () => {
    const w = await world();
    await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer,
        apps: [
          { product: 'docs', sightingId: w.docsSighting },
          { product: 'docs', sightingId: w.docsSighting },
        ],
      })
      .expect(422);
    await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({ customer, apps: [{ product: 'docs', sightingId: w.workSighting }] })
      .expect(404);
    await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin(['control:customers:write']))
      .send({ customer, apps: [] })
      .expect(403);
    expect((await h.http.get('/api/v1/admin/customers').set(admin())).body.total).toBe(0);
  });

  it('uses the only School deployment, and asks which one when there are several', async () => {
    const w = await world();
    const school = {
      product: 'school',
      tenant: { slug: 'al-noor', name: 'Al Noor School' },
      administrator: { email: 'principal@al-noor.example' },
    };
    await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({ customer, apps: [school] })
      .expect(201);
    await post('/admin/deployments', { product: 'school', name: 'school-two' });
    const refused = await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer: { name: 'Another' },
        apps: [{ ...school, tenant: { slug: 'another', name: 'Another School' } }],
      })
      .expect(422);
    expect(refused.body.details).toMatchObject({ field: 'deploymentId' });
    await h.http
      .post('/api/v1/admin/customers/setup')
      .set(admin())
      .send({
        customer: { name: 'Another' },
        apps: [
          {
            ...school,
            deploymentId: w.school.id,
            tenant: { slug: 'another', name: 'Another School' },
          },
        ],
      })
      .expect(201);
  });
});
