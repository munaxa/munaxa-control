import { parseSecretArn, secretsManagerDelivery } from './credential-delivery';

const sent: { input: Record<string, unknown>; region: string | undefined }[] = [];

vi.mock('@aws-sdk/client-secrets-manager', () => {
  class PutSecretValueCommand {
    constructor(readonly input: Record<string, unknown>) {}
  }
  class SecretsManagerClient {
    constructor(private readonly config: { region?: string }) {}
    send(command: PutSecretValueCommand) {
      sent.push({ input: command.input, region: this.config.region });
      return Promise.resolve({ VersionId: command.input['ClientRequestToken'] });
    }
  }
  return { SecretsManagerClient, PutSecretValueCommand };
});

const ARN =
  'arn:aws:secretsmanager:eu-central-1:229251310592:secret:munaxa-nonprod/work-api-control-token-Ab12Cd';

describe('parseSecretArn', () => {
  it('reads the region and the name without its suffix', () => {
    expect(parseSecretArn(ARN)).toEqual({
      region: 'eu-central-1',
      name: 'munaxa-nonprod/work-api-control-token',
    });
  });
  it.each([ARN.slice(0, -7), 'munaxa-nonprod/work-api-control-token', `${ARN}x`])(
    'refuses %s',
    (value) => expect(parseSecretArn(value)).toBeNull(),
  );
});

describe('secretsManagerDelivery', () => {
  it('writes one new version holding only CONTROL_PLANE_TOKEN, with the credential id as its id', async () => {
    const delivery = await secretsManagerDelivery();
    const id = '019489f0-0000-7000-8000-0000000000c1';
    const receipt = await delivery.deliver(
      { deployment: 'work-nonprod', product: 'work', secretArn: ARN },
      `mxc_${id}_secret`,
      id,
    );
    expect(receipt).toEqual({ secretName: 'munaxa-nonprod/work-api-control-token', versionId: id });
    expect(sent).toEqual([
      {
        region: 'eu-central-1',
        input: {
          SecretId: ARN,
          SecretString: JSON.stringify({ CONTROL_PLANE_TOKEN: `mxc_${id}_secret` }),
          ClientRequestToken: id,
        },
      },
    ]);
  });
});
