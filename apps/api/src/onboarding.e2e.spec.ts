import { createPublicKey, verify } from 'node:crypto';

import { startHarness, type Harness } from './testing/harness';

/**
 * "New school" in one action (`onboarding/onboarding.service.ts`, School walkthrough H-1): the
 * operator asks once; the School deployment picks the request up with its own credential, makes the
 * school and reports the tenant; Control then links it and starts the subscription.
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

/** A School deployment and its credential, another one, and a published School plan. */
async function world() {
  const school = await post<{ id: string }>('/admin/deployments', {
    product: 'school',
    name: 'school-nonprod',
  });
  const credential = await post<{ token: string }>(`/admin/deployments/${school.id}/credentials`, {
    label: 'school api',
  });
  const other = await post<{ id: string }>('/admin/deployments', {
    product: 'school',
    name: 'school-other',
  });
  const otherCredential = await post<{ token: string }>(
    `/admin/deployments/${other.id}/credentials`,
    { label: 'other api' },
  );
  const docs = await post<{ id: string }>('/admin/deployments', {
    product: 'docs',
    name: 'docs-nonprod',
  });
  const plan = await post<{ id: string }>('/admin/plans', {
    product: 'school',
    code: 'standard',
    name: 'School Standard',
  });
  const version = await post<{ id: string }>(`/admin/plans/${plan.id}/versions`, {
    features: [],
    limits: { students: 500 },
    billingPeriod: 'YEARLY',
    trialDays: 30,
  });
  await post(`/admin/plan-versions/${version.id}/publish`, {});
  return {
    school,
    other,
    docs,
    version,
    token: { Authorization: `Bearer ${credential.token}` },
    otherToken: { Authorization: `Bearer ${otherCredential.token}` },
  };
}

const newSchool = (
  w: Awaited<ReturnType<typeof world>>,
  overrides: Record<string, unknown> = {},
) => ({
  product: 'school',
  deploymentId: w.school.id,
  customer: { name: 'Al Noor Education', country: 'JO', contactEmail: 'office@al-noor.example' },
  tenant: { slug: 'al-noor', name: 'Al Noor School' },
  administrator: { email: 'Principal@Al-Noor.example', firstName: 'Rana', lastName: 'Haddad' },
  plan: { planVersionId: w.version.id, start: 'TRIAL' },
  ...overrides,
});

describe('a new school in one action', () => {
  it('goes from one request to a linked tenant with its subscription, and forgets the address', async () => {
    const w = await world();
    const asked = await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w))
      .expect(201);
    expect(asked.body).toMatchObject({
      status: 'PENDING',
      tenantSlug: 'al-noor',
      organisation: 'al-noor',
      adminEmail: 'principal@al-noor.example',
    });

    // The deployment sees exactly what to make; another deployment sees nothing.
    const pending = await h.http
      .get('/api/v1/products/school/onboardings')
      .set(w.token)
      .expect(200);
    expect(pending.body.items).toEqual([
      {
        id: asked.body.id,
        tenant: { slug: 'al-noor', name: 'Al Noor School' },
        organisation: 'al-noor',
        administrator: {
          email: 'principal@al-noor.example',
          firstName: 'Rana',
          lastName: 'Haddad',
        },
      },
    ]);
    const elsewhere = await h.http
      .get('/api/v1/products/school/onboardings')
      .set(w.otherToken)
      .expect(200);
    expect(elsewhere.body.items).toEqual([]);
    await h.http
      .post(`/api/v1/products/school/onboardings/${asked.body.id as string}`)
      .set(w.otherToken)
      .send({ outcome: 'done', tenantId: 'not-mine', invitation: 'invited' })
      .expect(404);

    const tenantId = '019489f0-0000-7000-8000-00000000a1a1';
    const done = await h.http
      .post(`/api/v1/products/school/onboardings/${asked.body.id as string}`)
      .set(w.token)
      .send({ outcome: 'done', tenantId, invitation: 'invited' })
      .expect(201);
    expect(done.body.status).toBe('DONE');
    expect(done.body.subscriptionId).toEqual(expect.any(String));

    // A repeated report of the same tenant is answered the same way.
    await h.http
      .post(`/api/v1/products/school/onboardings/${asked.body.id as string}`)
      .set(w.token)
      .send({ outcome: 'done', tenantId, invitation: 'invited' })
      .expect(201);

    // Linked to the new customer, served by the deployment, entitled under the trial.
    const entitlements = await h.http
      .get(`/api/v1/products/school/tenants/${tenantId}/entitlements`)
      .set(w.token)
      .expect(200);
    expect(entitlements.body.status).toBe('TRIAL');

    const row = await h.owner.tenantOnboarding.findUniqueOrThrow({
      where: { id: asked.body.id as string },
    });
    expect(row).toMatchObject({
      status: 'DONE',
      invitation: 'invited',
      adminEmail: null,
      adminFirstName: null,
      adminLastName: null,
    });
    const link = await h.owner.tenantLink.findUniqueOrThrow({ where: { id: row.tenantLinkId! } });
    expect(link).toMatchObject({ tenantRef: tenantId, deploymentId: w.school.id });
    const customer = await h.owner.customer.findUniqueOrThrow({ where: { id: link.customerId } });
    expect(customer.name).toBe('Al Noor Education');

    const actions = (await h.owner.auditEvent.findMany({ orderBy: { id: 'asc' } })).map(
      (event) => event.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'control.onboarding.requested',
        'licensing.customer.tenant_linked',
        'licensing.subscription.created',
        'control.onboarding.completed',
      ]),
    );
    // The principal's address is in no audit record.
    const audit = JSON.stringify(
      (await h.owner.auditEvent.findMany()).map((event) => event.payload),
    );
    expect(audit).not.toContain('principal@');

    const listed = await h.http.get('/api/v1/products/school/onboardings').set(w.token).expect(200);
    expect(listed.body.items).toEqual([]);
  });

  it("never gives a customer's school Munaxa's own organisation", async () => {
    const w = await world();
    for (const organisation of ['munaxa-group', 'munaxa', 'munaxa-demo', 'admin', 'root']) {
      const response = await h.http
        .post('/api/v1/admin/onboardings')
        .set(admin())
        .send(newSchool(w, { organisation }))
        .expect(422);
      expect(response.body.code).toBe('VALIDATION_FAILED');
    }
    // A school code that would become Munaxa's organisation by default, too.
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w, { tenant: { slug: 'munaxa-school', name: 'x' } }))
      .expect(422);
    // A school code too short to be an organisation key needs one named (400s, never a 500).
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w, { tenant: { slug: 'ab', name: 'x' } }))
      .expect(422);
    // The database refuses it even if the service did not.
    const customer = await h.owner.customer.create({
      data: { id: crypto.randomUUID(), name: 'x', createdBy: 'test' },
    });
    await expect(
      h.owner.tenantOnboarding.create({
        data: {
          id: crypto.randomUUID(),
          product: 'school',
          deploymentId: w.school.id,
          customerId: customer.id,
          tenantSlug: 'sneaky',
          displayName: 'x',
          organisation: 'munaxa-group',
          createdBy: 'test',
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses another product’s deployment, an unpublished plan, a duplicate and a mixed customer', async () => {
    const w = await world();
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w, { deploymentId: w.docs.id }))
      .expect(422);
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w, { product: 'work' }))
      .expect(422);
    const plan = await post<{ id: string }>('/admin/plans', {
      product: 'school',
      code: 'draft',
      name: 'Draft',
    });
    const draft = await post<{ id: string }>(`/admin/plans/${plan.id}/versions`, {
      features: [],
      limits: {},
      billingPeriod: 'YEARLY',
    });
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w, { plan: { planVersionId: draft.id, start: 'ACTIVE' } }))
      .expect(409);
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send({ ...newSchool(w), customerId: crypto.randomUUID() })
      .expect(422);

    await h.http.post('/api/v1/admin/onboardings').set(admin()).send(newSchool(w)).expect(201);
    const again = await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(newSchool(w, { organisation: 'al-noor-2' }))
      .expect(409);
    expect(again.body.code).toBe('ONBOARDING_EXISTS');
    // Only one customer was created: the refused requests left nothing behind.
    expect(await h.owner.customer.count()).toBe(1);
  });

  it('needs both customer and subscription rights', async () => {
    const w = await world();
    await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin(['control:customers:write', 'control:customers:read']))
      .send(newSchool(w))
      .expect(403);
    await h.http
      .get('/api/v1/admin/onboardings')
      .set(admin(['control:catalogue:read']))
      .expect(403);
    // A product credential is not an operator.
    await h.http.post('/api/v1/admin/onboardings').set(w.token).send(newSchool(w)).expect(401);
    // Trying again needs as much as asking (a retried request can still start a subscription).
    const asked = await post<{ id: string }>('/admin/onboardings', newSchool(w));
    await h.http
      .post(`/api/v1/products/school/onboardings/${asked.id}`)
      .set(w.token)
      .send({ outcome: 'failed', reason: 'IDENTITY_REFUSED' })
      .expect(201);
    await h.http
      .post(`/api/v1/admin/onboardings/${asked.id}/retry`)
      .set(admin(['control:customers:write', 'control:customers:read']))
      .send({})
      .expect(403);
    // An operator's list never shows the principal's name or address.
    const listed = await h.http.get('/api/v1/admin/onboardings').set(admin()).expect(200);
    const item = (listed.body.items as Record<string, unknown>[])[0]!;
    expect(item.tenantSlug).toBe('al-noor');
    for (const field of ['adminEmail', 'adminFirstName', 'adminLastName']) {
      expect(item).not.toHaveProperty(field);
    }
  });

  it('keeps a failed request for the operator to try again, then completes it', async () => {
    const w = await world();
    const asked = await post<{ id: string }>(
      '/admin/onboardings',
      newSchool(w, { plan: undefined }),
    );
    await h.http
      .post(`/api/v1/products/school/onboardings/${asked.id}`)
      .set(w.token)
      .send({ outcome: 'failed', reason: 'ORGANISATION_TAKEN' })
      .expect(201);
    let row = await h.owner.tenantOnboarding.findUniqueOrThrow({ where: { id: asked.id } });
    expect(row).toMatchObject({ status: 'FAILED', failure: 'ORGANISATION_TAKEN', attempts: 1 });
    expect(
      (await h.http.get('/api/v1/products/school/onboardings').set(w.token).expect(200)).body.items,
    ).toEqual([]);
    // Reports are codes, never free text.
    await h.http
      .post(`/api/v1/products/school/onboardings/${asked.id}`)
      .set(w.token)
      .send({ outcome: 'failed', reason: 'it broke for principal@al-noor.example' })
      .expect(422);

    await h.http
      .post(`/api/v1/admin/onboardings/${asked.id}/retry`)
      .set(admin())
      .send({})
      .expect(201);
    await h.http
      .post(`/api/v1/admin/onboardings/${asked.id}/retry`)
      .set(admin())
      .send({})
      .expect(409);
    await h.http
      .post(`/api/v1/products/school/onboardings/${asked.id}`)
      .set(w.token)
      .send({ outcome: 'done', tenantId: 'tenant-retry-1', invitation: 'exists' })
      .expect(201);
    row = await h.owner.tenantOnboarding.findUniqueOrThrow({ where: { id: asked.id } });
    expect(row).toMatchObject({ status: 'DONE', subscriptionId: null, invitation: 'exists' });
  });

  it("adds the school to the customer's existing organisation with an approval Control signed (ADR-0011)", async () => {
    const w = await world();
    const customer = await post<{ id: string }>('/admin/customers', { name: 'Acme Group' });
    const existing = (overrides: Record<string, unknown> = {}) =>
      newSchool(w, {
        customer: undefined,
        customerId: customer.id,
        organisation: 'acme',
        existingOrganisation: true,
        ...overrides,
      });

    // Only for a customer that exists, naming its organisation, and that already has Docs or Work.
    for (const body of [
      newSchool(w, { organisation: 'acme', existingOrganisation: true }),
      existing({ organisation: undefined }),
      existing(),
    ]) {
      await h.http.post('/api/v1/admin/onboardings').set(admin()).send(body).expect(422);
    }
    await post(`/admin/customers/${customer.id}/tenants`, {
      product: 'docs',
      tenantRef: 'acme-docs',
      deploymentType: 'SAAS',
      deploymentId: w.docs.id,
      displayName: 'Acme Docs',
    });

    const asked = await post<{ id: string; existingOrganisation: boolean }>(
      '/admin/onboardings',
      existing(),
    );
    expect(asked.existingOrganisation).toBe(true);
    const pending = await h.http
      .get('/api/v1/products/school/onboardings')
      .set(w.token)
      .expect(200);
    const [item] = pending.body.items as { organisation: string; approval?: string }[];
    expect(item?.organisation).toBe('acme');
    const approval = item?.approval ?? '';

    // A compact JWS Identity verifies with Control's published licence key alone.
    const [head = '', body = '', signature = ''] = approval.split('.');
    const keys = await h.http.get('/api/v1/licensing/public-keys').expect(200);
    const [{ publicKey }] = keys.body.keys as [{ publicKey: string }];
    expect(
      verify(
        'sha256',
        Buffer.from(`${head}.${body}`),
        { key: createPublicKey(publicKey), dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toMatchObject({ alg: 'ES256' });
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
    expect(claims).toMatchObject({
      typ: 'munaxa-organisation-approval',
      iss: 'munaxa-control',
      aud: 'munaxa-identity',
      org: 'acme',
      product: 'school',
      jti: asked.id,
    });
    expect((claims['exp'] as number) - (claims['iat'] as number)).toBe(24 * 60 * 60);

    // Another customer cannot name the same organisation to get it approved for itself.
    const other = await post<{ id: string }>('/admin/customers', { name: 'Not Acme' });
    await post(`/admin/customers/${other.id}/tenants`, {
      product: 'docs',
      tenantRef: 'not-acme-docs',
      deploymentType: 'SAAS',
      deploymentId: w.docs.id,
      displayName: 'Not Acme Docs',
    });
    const stolen = await h.http
      .post('/api/v1/admin/onboardings')
      .set(admin())
      .send(
        existing({
          customerId: other.id,
          tenant: { slug: 'not-acme', name: 'Not Acme School' },
          product: 'school',
        }),
      );
    expect(stolen.status).toBe(409);
    expect(stolen.body.code).toBe('ORGANISATION_OF_ANOTHER_CUSTOMER');

    // A request for a new organisation carries none.
    await post(
      '/admin/onboardings',
      newSchool(w, { tenant: { slug: 'al-amal', name: 'Al Amal School' } }),
    );
    const both = await h.http.get('/api/v1/products/school/onboardings').set(w.token).expect(200);
    const fresh = (both.body.items as { organisation: string }[]).find(
      (entry) => entry.organisation === 'al-amal',
    );
    expect(fresh).toBeDefined();
    expect(fresh).not.toHaveProperty('approval');
  });

  it('never moves a tenant already linked to another customer', async () => {
    const w = await world();
    const someoneElse = await post<{ id: string }>('/admin/customers', { name: 'Someone else' });
    await post(`/admin/customers/${someoneElse.id}/tenants`, {
      product: 'school',
      tenantRef: 'tenant-taken',
      deploymentType: 'SAAS',
      deploymentId: w.school.id,
      displayName: 'Taken',
    });
    const asked = await post<{ id: string }>('/admin/onboardings', newSchool(w));
    const response = await h.http
      .post(`/api/v1/products/school/onboardings/${asked.id}`)
      .set(w.token)
      .send({ outcome: 'done', tenantId: 'tenant-taken', invitation: 'invited' })
      .expect(409);
    expect(response.body.code).toBe('TENANT_LINKED_ELSEWHERE');
  });
});
