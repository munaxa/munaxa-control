import type { Product } from '../core/products';

/**
 * Delivering a newly issued service credential straight to the deployment that uses it.
 *
 * Without delivery, an operator copies the token from the portal and stores it in the product's
 * secret by hand: the step that twice lost the token's last character in Testing (24 Nov 2026).
 * With delivery, a deployment named in `CONTROL_CREDENTIAL_DELIVERY` gets its credential written
 * by this service into one dedicated AWS Secrets Manager secret (`<env>/<service>-control-token`),
 * as `{"CONTROL_PLANE_TOKEN": "mxc_..."}`, and the token is never shown to anybody.
 *
 * This service may only add versions to those secrets (`secretsmanager:PutSecretValue` and
 * `kms:GenerateDataKey` for exactly those ARNs): it cannot read them back, nor any other secret.
 * The product reads the secret's current version when its task starts.
 */
export interface DeliveryTarget {
  /** The Control deployment name (`product_deployment.name`), e.g. `school-nonprod`. */
  readonly deployment: string;
  /** The deployment's product. Delivery is refused if the deployment is another product's. */
  readonly product: Product;
  /** The full ARN of the dedicated secret. */
  readonly secretArn: string;
}

export interface DeliveryReceipt {
  /** The secret's name (from its ARN), safe to show and audit. */
  readonly secretName: string;
  /** The new secret version: the credential id, so the two can be matched in CloudTrail. */
  readonly versionId: string;
}

export interface CredentialDelivery {
  /** Writes `token` as the secret's new current version, with `versionId` as its version id. */
  deliver(target: DeliveryTarget, token: string, versionId: string): Promise<DeliveryReceipt>;
}

export const CREDENTIAL_DELIVERY = Symbol('CredentialDelivery');

/** The JSON key products read; it is the environment variable each product expects. */
export const TOKEN_KEY = 'CONTROL_PLANE_TOKEN';

const SECRET_ARN = /^arn:aws:secretsmanager:([a-z0-9-]+):(\d{12}):secret:(.+)-[A-Za-z0-9]{6}$/;

/** `arn:aws:secretsmanager:<region>:<account>:secret:<name>-<6 chars>`, or null. */
export function parseSecretArn(arn: string): { region: string; name: string } | null {
  const match = SECRET_ARN.exec(arn);
  if (match === null) return null;
  return { region: match[1] as string, name: match[3] as string };
}

/** Nothing configured: every credential is shown once, as before. */
export const noDelivery: CredentialDelivery = {
  deliver() {
    return Promise.reject(new Error('No credential delivery is configured.'));
  },
};

/** The Secrets Manager writer, loaded only when a delivery target is configured. */
export async function secretsManagerDelivery(): Promise<CredentialDelivery> {
  const { SecretsManagerClient, PutSecretValueCommand } =
    await import('@aws-sdk/client-secrets-manager');
  const clients = new Map<string, InstanceType<typeof SecretsManagerClient>>();
  const clientFor = (region: string) => {
    let client = clients.get(region);
    if (client === undefined) {
      // Two attempts at most: the call runs inside the issuing transaction, which must stay short.
      client = new SecretsManagerClient({ region, maxAttempts: 2 });
      clients.set(region, client);
    }
    return client;
  };
  return {
    async deliver(target, token, versionId) {
      const parsed = parseSecretArn(target.secretArn);
      if (parsed === null) throw new Error('The delivery target is not a secret ARN.');
      const answer = await clientFor(parsed.region).send(
        new PutSecretValueCommand({
          SecretId: target.secretArn,
          SecretString: JSON.stringify({ [TOKEN_KEY]: token }),
          // The version id is the credential id: a retried call writes the same version once.
          ClientRequestToken: versionId,
        }),
        { abortSignal: AbortSignal.timeout(8_000) },
      );
      return { secretName: parsed.name, versionId: answer.VersionId ?? versionId };
    },
  };
}
