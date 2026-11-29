import type {
  CredentialDelivery,
  DeliveryReceipt,
  DeliveryTarget,
} from './catalogue/credential-delivery';
import { startHarness, type Harness } from './testing/harness';

/**
 * Credential delivery (`catalogue/credential-delivery.ts`): for a deployment the environment names,
 * Control writes the new credential into that deployment's dedicated secret and never shows it.
 * AWS is stood in for by a recorder that can also be told to fail.
 */
const SCHOOL_SECRET =
  'arn:aws:secretsmanager:eu-central-1:229251310592:secret:munaxa-nonprod/school-api-control-token-AbC123';
const WORK_SECRET =
  'arn:aws:secretsmanager:eu-central-1:229251310592:secret:munaxa-nonprod/work-api-control-token-dEf456';

class RecordingDelivery implements CredentialDelivery {
  readonly calls: { target: DeliveryTarget; token: string; versionId: string }[] = [];
  failWith: Error | null = null;
  deliver(target: DeliveryTarget, token: string, versionId: string): Promise<DeliveryReceipt> {
    if (this.failWith !== null) return Promise.reject(this.failWith);
    this.calls.push({ target, token, versionId });
    const name = target.secretArn.split(':secret:')[1]?.slice(0, -7) ?? '';
    return Promise.resolve({ secretName: name, versionId });
  }
}

const delivery = new RecordingDelivery();
let h: Harness;

beforeAll(async () => {
  h = await startHarness(
    {
      CONTROL_CREDENTIAL_DELIVERY: JSON.stringify([
        { deployment: 'school-nonprod', product: 'school', secretArn: SCHOOL_SECRET },
        // Misconfigured on purpose: names Work's secret for a deployment that is Docs in Control.
        { deployment: 'docs-mislabelled', product: 'work', secretArn: WORK_SECRET },
      ]),
    },
    { credentialDelivery: delivery },
  );
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.reset();
  delivery.calls.length = 0;
  delivery.failWith = null;
});

const admin = () => ({ Authorization: `Bearer ${h.token()}` });

async function deployment(product: string, name: string): Promise<string> {
  const response = await h.http
    .post('/api/v1/admin/deployments')
    .set(admin())
    .send({ product, name })
    .expect(201);
  return response.body.id as string;
}

const issue = (deploymentId: string) =>
  h.http
    .post(`/api/v1/admin/deployments/${deploymentId}/credentials`)
    .set(admin())
    .send({ label: 'testing api' });

describe('credential delivery to AWS Secrets Manager', () => {
  it('writes the credential to the deployment’s secret and never returns it', async () => {
    const id = await deployment('school', 'school-nonprod');
    const response = await issue(id).expect(201);

    expect(response.body.token).toBeUndefined();
    expect(response.body.delivered).toEqual({
      secretName: 'munaxa-nonprod/school-api-control-token',
      versionId: response.body.id,
    });
    expect(delivery.calls).toHaveLength(1);
    const call = delivery.calls[0];
    expect(call?.target.secretArn).toBe(SCHOOL_SECRET);
    expect(call?.versionId).toBe(response.body.id);
    expect(call?.token).toMatch(new RegExp(`^mxc_${response.body.id as string}_`));
    expect(JSON.stringify(response.body)).not.toContain(call?.token);

    // The delivered token is a working credential of that deployment.
    await h.http
      .get('/api/v1/products/school/tenants/019489f0-0000-7000-8000-0000000000b1/entitlements')
      .set({ Authorization: `Bearer ${call?.token as string}` })
      .expect(404);
    // And the audit records where it went, never the token.
    const audit = await h.owner.auditEvent.findMany({
      where: { action: 'control.credential.issued' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.payload).toMatchObject({
      credentialId: response.body.id,
      deliveredTo: 'munaxa-nonprod/school-api-control-token',
      secretVersionId: response.body.id,
    });
    expect(JSON.stringify(audit[0]?.payload)).not.toContain('mxc_');
  });

  it('issues nothing when AWS refuses the write', async () => {
    const id = await deployment('school', 'school-nonprod');
    delivery.failWith = Object.assign(new Error('denied'), { name: 'AccessDeniedException' });
    const response = await issue(id).expect(502);

    expect(response.body.code).toBe('CREDENTIAL_DELIVERY_FAILED');
    expect(JSON.stringify(response.body)).not.toContain('mxc_');
    expect(await h.owner.serviceCredential.count()).toBe(0);
    expect(await h.owner.auditEvent.count({ where: { action: 'control.credential.issued' } })).toBe(
      0,
    );
  });

  it('refuses a target configured for another product, and writes nothing', async () => {
    const id = await deployment('docs', 'docs-mislabelled');
    const response = await issue(id).expect(409);

    expect(response.body.code).toBe('DELIVERY_PRODUCT_MISMATCH');
    expect(delivery.calls).toHaveLength(0);
    expect(await h.owner.serviceCredential.count()).toBe(0);
  });

  it('shows the credential once, as before, for a deployment with no target', async () => {
    const id = await deployment('docs', 'docs-eu-prod');
    const response = await issue(id).expect(201);

    expect(response.body.token).toMatch(/^mxc_/);
    expect(response.body.delivered).toBeUndefined();
    expect(delivery.calls).toHaveLength(0);
  });

  it('lists where each deployment’s credentials are delivered', async () => {
    await deployment('school', 'school-nonprod');
    await deployment('docs', 'docs-eu-prod');
    const response = await h.http.get('/api/v1/admin/deployments').set(admin()).expect(200);
    const byName = Object.fromEntries(
      (response.body as { name: string; delivery: unknown }[]).map((d) => [d.name, d.delivery]),
    );
    expect(byName).toEqual({
      'docs-eu-prod': null,
      'school-nonprod': { secretName: 'munaxa-nonprod/school-api-control-token' },
    });
  });
});
