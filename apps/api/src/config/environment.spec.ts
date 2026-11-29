import { generateKeyPairSync } from 'node:crypto';

import { ConfigurationError, loadEnvironment } from './environment';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PRIVATE = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const base = {
  DATABASE_URL: 'postgresql://control_app@localhost:5432/control',
  OPERATOR_AUTH_ISSUER: 'https://munaxa.example/api/auth',
  OPERATOR_AUTH_PUBLIC_KEYS: JSON.stringify([{ kid: 'identity-1', publicKey: PUBLIC }]),
  OPERATOR_ORGANISATION_ID: 'munaxa-group',
  LICENCE_SIGNING_PRIVATE_KEY_FILE: '/run/secrets/licence.pem',
  LICENCE_SIGNING_KID: 'licence-2026-1',
};
const reads = () => PRIVATE;
const access = {
  OPERATOR_ACCESS_TEAM_DOMAIN: 'https://munaxa.cloudflareaccess.com',
  OPERATOR_ACCESS_AUDIENCE: 'd'.repeat(64),
};

describe('loadEnvironment', () => {
  it('accepts production with an operator allow-list, or with MFA required', () => {
    const production = {
      ...base,
      ...access,
      NODE_ENV: 'production',
      LICENCE_SIGNING_BACKEND: 'FILE',
    };
    expect(
      loadEnvironment({ ...production, OPERATOR_SUBJECT_ALLOWLIST: ' a , b ' }, reads)
        .operatorSubjects,
    ).toEqual(new Set(['a', 'b']));
    expect(
      loadEnvironment({ ...production, OPERATOR_REQUIRE_MFA: 'true' }, reads).operatorSubjects.size,
    ).toBe(0);
  });

  it('loads a complete configuration with safe defaults', () => {
    const environment = loadEnvironment(base, reads);
    expect(environment).toMatchObject({
      operatorAudience: ['munaxa-control'],
      OPERATOR_REQUIRE_MFA: false,
      LICENCE_MAX_TERM_DAYS: 400,
      ENTITLEMENT_CACHE_SECONDS: 30,
    });
  });

  it.each([
    [
      'a private key among the operator keys',
      { OPERATOR_AUTH_PUBLIC_KEYS: JSON.stringify([{ kid: 'k', publicKey: PRIVATE }]) },
    ],
    ['no operator key', { OPERATOR_AUTH_PUBLIC_KEYS: '[]' }],
    [
      'duplicate kids',
      {
        OPERATOR_AUTH_PUBLIC_KEYS: JSON.stringify([
          { kid: 'k', publicKey: PUBLIC },
          { kid: 'k', publicKey: PUBLIC },
        ]),
      },
    ],
    [
      'a previous licence key repeating the current kid',
      {
        LICENCE_PREVIOUS_PUBLIC_KEYS: JSON.stringify([
          { kid: 'licence-2026-1', publicKey: PUBLIC },
        ]),
      },
    ],
    [
      'production without MFA and without an operator allow-list',
      { ...access, NODE_ENV: 'production', LICENCE_SIGNING_BACKEND: 'FILE' },
    ],
    [
      'production without an explicit signing backend',
      { ...access, NODE_ENV: 'production', OPERATOR_SUBJECT_ALLOWLIST: 'operator-1' },
    ],
    [
      'a plain-http issuer in production',
      {
        ...access,
        NODE_ENV: 'production',
        LICENCE_SIGNING_BACKEND: 'FILE',
        OPERATOR_AUTH_ISSUER: 'http://munaxa.example/api/auth',
        OPERATOR_SUBJECT_ALLOWLIST: 'operator-1',
      },
    ],
    [
      'production without Cloudflare Access and without MFA',
      {
        NODE_ENV: 'production',
        LICENCE_SIGNING_BACKEND: 'FILE',
        OPERATOR_SUBJECT_ALLOWLIST: 'operator-1',
      },
    ],
    [
      'production without Cloudflare Access and without an operator allow-list',
      {
        NODE_ENV: 'production',
        LICENCE_SIGNING_BACKEND: 'FILE',
        OPERATOR_REQUIRE_MFA: 'true',
      },
    ],
    [
      'an Access team domain without its audience',
      { OPERATOR_ACCESS_TEAM_DOMAIN: access.OPERATOR_ACCESS_TEAM_DOMAIN },
    ],
    [
      'an Access audience without its team domain',
      { OPERATOR_ACCESS_AUDIENCE: access.OPERATOR_ACCESS_AUDIENCE },
    ],
    [
      'an Access team domain over http',
      { ...access, OPERATOR_ACCESS_TEAM_DOMAIN: 'http://munaxa.cloudflareaccess.com' },
    ],
    [
      'an Access team domain on another host',
      { ...access, OPERATOR_ACCESS_TEAM_DOMAIN: 'https://munaxa.example.com' },
    ],
    [
      'an Access team domain with a path',
      { ...access, OPERATOR_ACCESS_TEAM_DOMAIN: 'https://munaxa.cloudflareaccess.com/cdn-cgi' },
    ],
    [
      'an Access audience that is not an AUD tag',
      { ...access, OPERATOR_ACCESS_AUDIENCE: 'munaxa control' },
    ],
  ])('refuses %s', (_label, patch) => {
    expect(() => loadEnvironment({ ...base, ...patch }, reads)).toThrow(ConfigurationError);
  });

  it('turns Cloudflare Access on with both settings, and leaves it off without them', () => {
    expect(loadEnvironment({ ...base, ...access }, reads).operatorAccess).toEqual({
      teamDomain: 'https://munaxa.cloudflareaccess.com',
      audience: 'd'.repeat(64),
    });
    expect(loadEnvironment(base, reads).operatorAccess).toBeNull();
  });

  it('runs production without Cloudflare Access only with Identity MFA and an allow-list', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      LICENCE_SIGNING_BACKEND: 'FILE',
      OPERATOR_SUBJECT_ALLOWLIST: 'operator-1',
    };
    expect(() => loadEnvironment(production, reads)).toThrow(
      /OPERATOR_REQUIRE_MFA: must be true in production without Cloudflare Access/,
    );
    expect(() =>
      loadEnvironment(
        { ...production, OPERATOR_REQUIRE_MFA: 'true', OPERATOR_SUBJECT_ALLOWLIST: '' },
        reads,
      ),
    ).toThrow(/OPERATOR_SUBJECT_ALLOWLIST: required in production without Cloudflare Access/);
    const environment = loadEnvironment({ ...production, OPERATOR_REQUIRE_MFA: 'true' }, reads);
    expect(environment.operatorAccess).toBeNull();
    expect(environment.OPERATOR_REQUIRE_MFA).toBe(true);
    expect(environment.operatorSubjects).toEqual(new Set(['operator-1']));
  });

  it('refuses a signing key that cannot be read or is not a private key', () => {
    expect(() =>
      loadEnvironment(base, () => {
        throw new Error('ENOENT');
      }),
    ).toThrow(/cannot be read/);
    expect(() => loadEnvironment(base, () => PUBLIC)).toThrow(/not a PEM private key/);
  });

  it('refuses a missing issuer or organisation', () => {
    const { OPERATOR_ORGANISATION_ID: _o, ...withoutOrganisation } = base;
    expect(() => loadEnvironment(withoutOrganisation, reads)).toThrow(ConfigurationError);
  });

  describe('CONTROL_CREDENTIAL_DELIVERY', () => {
    const arn = (name: string) =>
      `arn:aws:secretsmanager:eu-central-1:229251310592:secret:munaxa-nonprod/${name}-Ab12Cd`;
    const target = {
      deployment: 'school-nonprod',
      product: 'school',
      secretArn: arn('school-api-control-token'),
    };
    const issues = (value: unknown) => {
      try {
        loadEnvironment({ ...base, CONTROL_CREDENTIAL_DELIVERY: JSON.stringify(value) }, reads);
        return [];
      } catch (error) {
        return (error as ConfigurationError).issues;
      }
    };

    it('is empty by default and parses its targets', () => {
      expect(loadEnvironment(base, reads).credentialDelivery).toEqual([]);
      expect(
        loadEnvironment({ ...base, CONTROL_CREDENTIAL_DELIVERY: JSON.stringify([target]) }, reads)
          .credentialDelivery,
      ).toEqual([target]);
    });

    it.each([
      ['not JSON', 'nope', 'is not JSON'],
      ['an unknown product', [{ ...target, product: 'crm' }], 'JSON array'],
      ['an extra field', [{ ...target, extra: 1 }], 'JSON array'],
      ['a name-only ARN', [{ ...target, secretArn: target.secretArn.slice(0, -7) }], 'full'],
      ['an application bundle', [{ ...target, secretArn: arn('school-api') }], '-control-token'],
      [
        'a repeated deployment',
        [target, { ...target, secretArn: arn('x-control-token') }],
        'duplicate',
      ],
      ['a shared secret', [target, { ...target, deployment: 'school-other' }], 'same secret'],
    ])('refuses %s', (_, value, message) => {
      const raw = typeof value === 'string' ? value : JSON.stringify(value);
      let found: readonly string[] = [];
      try {
        loadEnvironment({ ...base, CONTROL_CREDENTIAL_DELIVERY: raw }, reads);
      } catch (error) {
        found = (error as ConfigurationError).issues;
      }
      expect(found.join('\n')).toContain(message);
      expect(issues([target])).toEqual([]);
    });
  });
});
