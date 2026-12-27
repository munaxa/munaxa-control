import { FormInputError } from './forms';

/**
 * What each product checks, so an operator picks a plan's features and limits from a list instead
 * of typing keys.
 *
 * The products own these keys; Control stores them in plans without interpreting them. This list
 * mirrors each product's own catalogue and must change when one does:
 *
 * - Docs: `munaxa-docs/packages/domain/src/licensing.ts` (`DocsFeature`, `DocsLimit`)
 * - Work: `munaxa-work/apps/api/src/licensing/catalogue.ts` (`WorkFeature`, `WorkLimit`, ADR-0079)
 * - School: `munaxa-school/packages/domain/src/subscription.ts` (`PlanFeature`, `LimitKey`)
 *
 * The shared contract (`@munaxa/licensing`) reads a limit a plan does not list as zero, so a new
 * version always lists every limit its product has: a number, or unlimited.
 */

export interface CatalogueFeature {
  readonly key: string;
  readonly name: string;
  readonly description: string;
}

/**
 * How a limit is entered and stored. `count` is a whole number of things. `gb` is entered and
 * stored in gigabytes. `bytes` is entered in gigabytes and stored in bytes, which is what the
 * product counts.
 */
export type LimitUnit = 'count' | 'gb' | 'bytes';

export interface CatalogueLimit {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly unit: LimitUnit;
  /** The value a new plan starts with, in the unit it is entered in. `null` is unlimited. */
  readonly defaultValue: number | null;
}

export interface ProductCatalogue {
  readonly features: readonly CatalogueFeature[];
  readonly limits: readonly CatalogueLimit[];
  /** What every plan of the product includes without a feature. */
  readonly alwaysIncluded: string;
  /** Anything the operator should know before relying on these features. */
  readonly note?: string;
}

/** One gigabyte, as Docs counts storage (binary: 1024³ bytes). */
export const BYTES_PER_GB = 1024 ** 3;

export const PLAN_CATALOGUE: Readonly<Record<string, ProductCatalogue>> = {
  docs: {
    alwaysIncluded:
      'Documents, libraries, versions, search, workflows, retention, reports and the audit log in the app.',
    features: [
      {
        key: 'api.access',
        name: 'API access',
        description:
          'The customer can create API clients and keys so their own systems can call Munaxa Docs.',
      },
      {
        key: 'integration.webhooks',
        name: 'Webhooks',
        description: "Munaxa Docs sends events, such as a new document, to the customer's systems.",
      },
      {
        key: 'sso.federation',
        name: "Sign-in with the customer's identity provider",
        description:
          'Staff sign in through the identity provider the customer already uses (federated single sign-on).',
      },
      {
        key: 'audit.stream',
        name: 'Audit stream',
        description:
          "The audit log is streamed to the customer's security monitoring system (SIEM).",
      },
      {
        key: 'esignature',
        name: 'Electronic signatures',
        description: 'Documents can be sent out and signed electronically.',
      },
    ],
    limits: [
      {
        key: 'users',
        name: 'Users',
        description:
          'Accounts that can sign in or have been invited. Disabled accounts do not count.',
        unit: 'count',
        defaultValue: 25,
      },
      {
        key: 'storage.bytes',
        name: 'Storage',
        description:
          'Space for stored files, after duplicates are removed. Previews and thumbnails do not count.',
        unit: 'bytes',
        defaultValue: 100,
      },
    ],
  },
  work: {
    alwaysIncluded:
      'People, organisation structure, employment, onboarding, attendance, leave, documents, letters and approvals.',
    features: [
      {
        key: 'payroll',
        name: 'Payroll',
        description: 'Pay runs, payslips and payroll reports.',
      },
      {
        key: 'compensation',
        name: 'Compensation',
        description: 'Salary structures, pay grades, allowances and pay changes.',
      },
      {
        key: 'recruitment',
        name: 'Recruitment',
        description: 'Job openings, candidates, interviews and hiring.',
      },
      {
        key: 'performance',
        name: 'Performance',
        description: 'Goals, review cycles and appraisals.',
      },
      {
        key: 'learning',
        name: 'Learning',
        description: 'Training courses, enrolments and learning records.',
      },
      {
        key: 'career',
        name: 'Career',
        description: 'Career paths, development plans and succession planning.',
      },
      {
        key: 'relations',
        name: 'Employee relations',
        description: 'Cases, investigations and disciplinary actions.',
      },
      {
        key: 'assets',
        name: 'Assets',
        description: 'Company equipment handed to employees, and its return when they leave.',
      },
    ],
    limits: [
      {
        key: 'employees',
        name: 'Employees',
        description:
          'How many employees the company can have on record: every employment that has not ended. When it is reached, no one new can be hired.',
        unit: 'count',
        defaultValue: 50,
      },
    ],
  },
  school: {
    alwaysIncluded:
      'Admissions, students, attendance, finance, academics, timetable, communication, reports, the parent portal and the student app.',
    note: 'School switches Bus tracking, Recruitment, Performance reviews and Staff training off when a plan leaves them out; with them in the plan, the school still switches each one on itself. It records the other features on the plan but does not yet switch them off. The limits below are enforced.',
    features: [
      {
        key: 'api',
        name: 'API access',
        description: "The school's own systems can call Munaxa School.",
      },
      {
        key: 'ai_assistant',
        name: 'AI Assistant',
        description: 'The AI assistant for staff.',
      },
      {
        key: 'sso',
        name: 'Single sign-on',
        description: "Staff sign in through the school's own identity provider.",
      },
      {
        key: 'jofotara',
        name: 'JoFotara e-invoicing',
        description: "Invoices are sent to Jordan's national JoFotara e-invoicing system.",
      },
      {
        key: 'advanced_reports',
        name: 'Advanced reports',
        description: 'Reports beyond the standard set.',
      },
      {
        key: 'automation',
        name: 'Automation',
        description: 'Automatic actions and reminders.',
      },
      {
        key: 'branding',
        name: 'Custom branding',
        description: "The school's own logo and colours.",
      },
      {
        key: 'white_label',
        name: 'White label',
        description: "The school's own brand in place of Munaxa's.",
      },
      {
        key: 'custom_integrations',
        name: 'Custom integrations',
        description: 'Connections built for this school.',
      },
      {
        key: 'dedicated_support',
        name: 'Dedicated support',
        description: 'A named support contact.',
      },
      {
        key: 'enterprise_security',
        name: 'Enterprise security',
        description: 'Additional security controls for large schools and groups.',
      },
      {
        key: 'enterprise_ai',
        name: 'Enterprise AI',
        description: 'AI features for large schools and groups.',
      },
      {
        key: 'bus_tracking',
        name: 'Bus tracking',
        description:
          "Live bus tracking, the Munaxa Driver app and the parents' Bus tab. Without it the school cannot use buses.",
      },
      {
        key: 'recruitment',
        name: 'Recruitment',
        description:
          'Job postings, applicants, interviews and hiring. Off until the school switches it on.',
      },
      {
        key: 'performance',
        name: 'Performance reviews',
        description: 'Review cycles, staff reviews and goals. Off until the school switches it on.',
      },
      {
        key: 'training',
        name: 'Staff training',
        description:
          'Training courses and staff training records. Off until the school switches it on.',
      },
    ],
    limits: [
      {
        key: 'students',
        name: 'Students',
        description: 'Enrolled students. When it is reached, no new student can be admitted.',
        unit: 'count',
        defaultValue: 300,
      },
      {
        key: 'campuses',
        name: 'Campuses',
        description: 'Campuses the school can set up.',
        unit: 'count',
        defaultValue: 1,
      },
      {
        key: 'staff',
        name: 'Staff',
        description: 'Staff members on record.',
        unit: 'count',
        defaultValue: 20,
      },
      {
        key: 'storage_gb',
        name: 'Storage',
        description: 'Space for uploaded files.',
        unit: 'gb',
        defaultValue: 10,
      },
    ],
  },
};

export const catalogueFor = (product: string): ProductCatalogue | undefined =>
  PLAN_CATALOGUE[product];

/** The name of a feature, or the key itself when the catalogue does not know it. */
export const featureName = (product: string, key: string): string =>
  catalogueFor(product)?.features.find((f) => f.key === key)?.name ?? key;

/** The name of a limit, or the key itself when the catalogue does not know it. */
export const limitName = (product: string, key: string): string =>
  catalogueFor(product)?.limits.find((l) => l.key === key)?.name ?? key;

/** A stored limit as the operator reads it: "25", "100 GB", "Unlimited". */
export function describeLimit(product: string, key: string, stored: number | null): string {
  if (stored === null) return 'Unlimited';
  const unit = catalogueFor(product)?.limits.find((l) => l.key === key)?.unit ?? 'count';
  if (unit === 'bytes') return `${formatNumber(stored / BYTES_PER_GB)} GB`;
  if (unit === 'gb') return `${formatNumber(stored)} GB`;
  return formatNumber(stored);
}

const formatNumber = (value: number): string =>
  value.toLocaleString('en', { maximumFractionDigits: 2 });

/** A stored limit in the unit it is entered in, for prefilling a form. */
export function toEntered(limit: CatalogueLimit, stored: number | null): number | null {
  if (stored === null) return null;
  return limit.unit === 'bytes' ? stored / BYTES_PER_GB : stored;
}

/** The terms a version starts from: the given ones where the catalogue knows them, else defaults. */
export function initialTerms(
  product: string,
  from?: { features: readonly string[]; limits: Readonly<Record<string, number | null>> },
): {
  features: string[];
  limits: Record<string, number | null>;
  /** Keys in `from` the catalogue does not list, so they are not carried over. */
  dropped: string[];
} {
  const catalogue = catalogueFor(product);
  if (catalogue === undefined) return { features: [], limits: {}, dropped: [] };
  const known = new Set(catalogue.features.map((f) => f.key));
  const limits: Record<string, number | null> = {};
  for (const limit of catalogue.limits) {
    limits[limit.key] =
      from === undefined
        ? limit.defaultValue
        : // A limit the version did not list was zero to the product, so it starts at zero here.
          limit.key in from.limits
          ? toEntered(limit, from.limits[limit.key] ?? null)
          : 0;
  }
  const knownLimits = new Set(catalogue.limits.map((l) => l.key));
  return {
    features: (from?.features ?? []).filter((f) => known.has(f)),
    limits,
    dropped: [
      ...(from?.features ?? []).filter((f) => !known.has(f)),
      ...Object.keys(from?.limits ?? {}).filter((k) => !knownLimits.has(k)),
    ],
  };
}

/** The form field holding a limit's number, and the one saying it is unlimited. */
export const limitField = (key: string): string => `limit:${key}`;
export const unlimitedField = (key: string): string => `unlimited:${key}`;

/**
 * Reads the picked features and limits from a submitted form, refusing anything the product does
 * not check. Every limit of the product is in the result, so none is left to read as zero.
 */
export function readTerms(
  product: string,
  data: FormData,
): { features: string[]; limits: Record<string, number | null> } {
  const catalogue = catalogueFor(product);
  if (catalogue === undefined)
    throw new FormInputError(`${product} is not a product Control sells.`);
  const known = new Set(catalogue.features.map((f) => f.key));
  const features = [
    ...new Set(
      data.getAll('features').filter((v): v is string => typeof v === 'string' && v !== ''),
    ),
  ];
  for (const feature of features) {
    if (!known.has(feature))
      throw new FormInputError(
        `${feature} is not a ${product} feature. Reload the page and pick again.`,
      );
  }
  const limits: Record<string, number | null> = {};
  for (const limit of catalogue.limits) {
    if (data.get(unlimitedField(limit.key)) !== null) {
      limits[limit.key] = null;
      continue;
    }
    const raw = data.get(limitField(limit.key));
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text === '') throw new FormInputError(`${limit.name}: enter a number, or tick Unlimited.`);
    // Storage counted in bytes is entered in GB and may be a fraction of one, e.g. 0.5.
    const pattern = limit.unit === 'bytes' ? /^\d+(\.\d+)?$/ : /^\d+$/;
    if (!pattern.test(text) || !Number.isFinite(Number(text)))
      throw new FormInputError(
        limit.unit === 'bytes'
          ? `${limit.name}: enter a number of GB, 0 or more.`
          : `${limit.name}: enter a whole number of 0 or more.`,
      );
    const entered = Number(text);
    const stored = limit.unit === 'bytes' ? Math.round(entered * BYTES_PER_GB) : entered;
    if (!Number.isSafeInteger(stored))
      throw new FormInputError(`${limit.name}: ${text} is too large.`);
    limits[limit.key] = stored;
  }
  return { features: features.filter((f) => known.has(f)), limits };
}
