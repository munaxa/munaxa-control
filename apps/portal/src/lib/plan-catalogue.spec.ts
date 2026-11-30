import { FormInputError } from './forms';
import {
  BYTES_PER_GB,
  PLAN_CATALOGUE,
  describeLimit,
  featureName,
  initialTerms,
  limitField,
  readTerms,
  unlimitedField,
} from './plan-catalogue';

const form = (entries: [string, string][]): FormData => {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
};

describe('PLAN_CATALOGUE', () => {
  it('mirrors what each product checks', () => {
    // A change here is a change in a product's own catalogue: see the file's header for where.
    expect(PLAN_CATALOGUE['docs']?.features.map((f) => f.key)).toEqual([
      'api.access',
      'integration.webhooks',
      'sso.federation',
      'audit.stream',
      'esignature',
    ]);
    expect(PLAN_CATALOGUE['docs']?.limits.map((l) => l.key)).toEqual(['users', 'storage.bytes']);
    expect(PLAN_CATALOGUE['work']?.features.map((f) => f.key)).toEqual([
      'payroll',
      'compensation',
      'recruitment',
      'performance',
      'learning',
      'career',
      'relations',
      'assets',
    ]);
    expect(PLAN_CATALOGUE['work']?.limits.map((l) => l.key)).toEqual(['employees']);
    expect(PLAN_CATALOGUE['school']?.limits.map((l) => l.key)).toEqual([
      'students',
      'campuses',
      'staff',
      'storage_gb',
    ]);
    expect(PLAN_CATALOGUE['school']?.features).toHaveLength(12);
  });

  it('gives every entry a name and a description, and keys in the shared grammar', () => {
    for (const catalogue of Object.values(PLAN_CATALOGUE)) {
      for (const entry of [...catalogue.features, ...catalogue.limits]) {
        expect(entry.name.length).toBeGreaterThan(0);
        expect(entry.description.length).toBeGreaterThan(0);
        expect(entry.key).toMatch(/^[a-z][a-z0-9._-]*$/);
      }
    }
  });
});

describe('readTerms', () => {
  it('reads ticked features and every limit, converting GB to bytes where the product counts bytes', () => {
    const terms = readTerms(
      'docs',
      form([
        ['features', 'api.access'],
        ['features', 'esignature'],
        ['features', 'api.access'],
        [limitField('users'), '25'],
        [limitField('storage.bytes'), '100'],
      ]),
    );
    expect(terms).toEqual({
      features: ['api.access', 'esignature'],
      limits: { users: 25, 'storage.bytes': 100 * BYTES_PER_GB },
    });
  });

  it('takes a fraction of a GB where the product counts bytes, but not for a count', () => {
    expect(
      readTerms(
        'docs',
        form([
          [limitField('users'), '5'],
          [limitField('storage.bytes'), '0.5'],
        ]),
      ).limits,
    ).toEqual({ users: 5, 'storage.bytes': BYTES_PER_GB / 2 });
    expect(() =>
      readTerms(
        'docs',
        form([
          [limitField('users'), '2.5'],
          [limitField('storage.bytes'), '1'],
        ]),
      ),
    ).toThrow(/whole number/);
  });

  it('reads Unlimited as null whatever the number says', () => {
    expect(readTerms('work', form([[unlimitedField('employees'), 'on']])).limits).toEqual({
      employees: null,
    });
  });

  it('keeps School storage in GB', () => {
    const terms = readTerms(
      'school',
      form([
        [limitField('students'), '300'],
        [limitField('campuses'), '1'],
        [limitField('staff'), '0'],
        [limitField('storage_gb'), '10'],
      ]),
    );
    expect(terms.limits).toEqual({ students: 300, campuses: 1, staff: 0, storage_gb: 10 });
  });

  it('refuses a feature the product does not check, a missing limit and a bad number', () => {
    expect(() =>
      readTerms(
        'work',
        form([
          ['features', 'esignature'],
          [limitField('employees'), '5'],
        ]),
      ),
    ).toThrow(FormInputError);
    expect(() => readTerms('work', form([]))).toThrow(/Employees/);
    for (const value of ['-1', '2.5', '1e3', 'ten']) {
      expect(() => readTerms('work', form([[limitField('employees'), value]])), value).toThrow(
        FormInputError,
      );
    }
    expect(() => readTerms('crm', form([]))).toThrow(FormInputError);
  });
});

describe('initialTerms', () => {
  it('starts a new plan from the defaults', () => {
    expect(initialTerms('work')).toEqual({
      features: [],
      limits: { employees: 50 },
      dropped: [],
    });
  });

  it('starts a new version from the latest one, in entered units, and names what it drops', () => {
    expect(
      initialTerms('docs', {
        features: ['api.access', 'old.feature'],
        limits: { users: null, 'storage.bytes': 5 * BYTES_PER_GB, seats: 3 },
      }),
    ).toEqual({
      features: ['api.access'],
      limits: { users: null, 'storage.bytes': 5 },
      dropped: ['old.feature', 'seats'],
    });
  });

  it('starts a limit the latest version left out at zero, which is what the product read', () => {
    expect(initialTerms('docs', { features: [], limits: { users: 10 } }).limits).toEqual({
      users: 10,
      'storage.bytes': 0,
    });
  });
});

describe('names', () => {
  it('reads keys as names and limits in their unit', () => {
    expect(featureName('work', 'payroll')).toBe('Payroll');
    expect(featureName('work', 'unknown')).toBe('unknown');
    expect(describeLimit('docs', 'storage.bytes', 100 * BYTES_PER_GB)).toBe('100 GB');
    expect(describeLimit('school', 'storage_gb', 10)).toBe('10 GB');
    expect(describeLimit('work', 'employees', 1500)).toBe('1,500');
    expect(describeLimit('work', 'employees', null)).toBe('Unlimited');
  });
});
