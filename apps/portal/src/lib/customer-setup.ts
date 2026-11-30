/**
 * The guided "New customer" and "Add an app" flow: what the operator is offered, in plain words,
 * and how the form becomes the API's `apps` list. Pure, so it is tested without a browser.
 */
import { FormInputError } from './forms';
import { formatDate, formatMoney, productName } from './format';
import type { Plan, TenantSighting } from './types';

export const APPS = ['docs', 'work', 'school'] as const;
export type App = (typeof APPS)[number];

/** One line each, for an operator who has never seen the products. */
export const APP_SUMMARY: Readonly<Record<App, string>> = {
  docs: 'Documents, folders and approvals.',
  work: 'People, leave, payroll and HR.',
  school: 'Students, classes, attendance and parents.',
};

/** A plan the operator can sell, in words: its name, price and trial. */
export interface PlanChoice {
  readonly id: string;
  readonly product: string;
  readonly label: string;
  readonly detail: string;
  readonly trialDays: number;
  readonly paid: boolean;
}

const PERIOD: Readonly<Record<string, string>> = { MONTHLY: 'a month', YEARLY: 'a year' };

/**
 * The published terms of each plan. A plan with one published version shows just its name; the
 * version number appears only when two of a plan's versions are on sale at once.
 */
export function planChoices(plans: readonly Plan[]): PlanChoice[] {
  return plans.flatMap((plan) => {
    const published = plan.versions.filter((v) => v.state === 'PUBLISHED');
    return published.map((v) => {
      const price =
        v.priceMinor === null || v.currency === null
          ? null
          : `${formatMoney(v.priceMinor, v.currency)}${v.billingPeriod === null ? '' : ` ${PERIOD[v.billingPeriod]}`}`;
      return {
        id: v.id,
        product: plan.product,
        label: published.length > 1 ? `${plan.name} (terms version ${v.version})` : plan.name,
        detail: [price, v.trialDays > 0 ? `${v.trialDays}-day free trial` : null]
          .filter((part) => part !== null)
          .join(' · '),
        trialDays: v.trialDays,
        paid: v.billingPeriod !== null,
      };
    });
  });
}

/** How a reported organisation reads in a list: its name, or what little is known about it. */
export function organisationLabel(sighting: TenantSighting): string {
  const seen = `last used ${formatDate(sighting.lastSeenAt)}`;
  if (sighting.label !== null && sighting.label.trim() !== '') return `${sighting.label} (${seen})`;
  return `Unnamed ${productName(sighting.product)} organisation ending …${sighting.tenantRef.slice(-6)} (${seen})`;
}

/** A school code from the school's name: lowercase words joined by "-", as staff will type it. */
export function suggestSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

type Plain = Record<string, unknown>;

const text = (data: FormData, name: string): string | undefined => {
  const value = data.get(name);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

/** The plan part of an app: none when the operator chose "decide later". */
function planOf(data: FormData, app: App): Plain | undefined {
  const planVersionId = text(data, `${app}.planVersionId`);
  if (planVersionId === undefined) return undefined;
  const start = text(data, `${app}.start`) ?? 'TRIAL';
  if (start !== 'TRIAL' && start !== 'ACTIVE')
    throw new FormInputError('Choose how the plan starts.');
  return { planVersionId, start };
}

/**
 * The apps the operator ticked, as `POST /admin/customers/setup` (or `/{id}/apps`) takes them.
 * Field names are `<app>.<field>`; an app is included only when `<app>.add` is ticked.
 */
export function readApps(data: FormData): Plain[] {
  const apps: Plain[] = [];
  for (const app of APPS) {
    if (data.get(`${app}.add`) !== 'on') continue;
    const plan = planOf(data, app);
    if (app === 'school') {
      const name = text(data, 'school.name');
      const email = text(data, 'school.adminEmail');
      if (name === undefined) throw new FormInputError("Enter the school's name.");
      if (email === undefined) throw new FormInputError("Enter the principal's email.");
      const slug = (text(data, 'school.slug') ?? suggestSlug(name)).toLowerCase();
      if (slug === '') throw new FormInputError('Enter a school code, for example al-noor.');
      const organisation = text(data, 'school.organisation')?.toLowerCase();
      const joins = data.get('school.existingOrganisation') === 'on';
      if (joins && organisation === undefined) {
        throw new FormInputError(
          "Enter the customer's existing Munaxa organisation, or untick the box to give the school its own.",
        );
      }
      const firstName = text(data, 'school.adminFirstName');
      const lastName = text(data, 'school.adminLastName');
      const deploymentId = text(data, 'school.deploymentId');
      apps.push({
        product: 'school',
        ...(deploymentId !== undefined && { deploymentId }),
        tenant: { slug, name },
        ...(organisation !== undefined && { organisation }),
        ...(joins && { existingOrganisation: true }),
        administrator: {
          email,
          ...(firstName !== undefined && { firstName }),
          ...(lastName !== undefined && { lastName }),
        },
        ...(plan !== undefined && { plan }),
      });
      continue;
    }
    const sightingId = text(data, `${app}.sightingId`);
    if (sightingId === undefined) {
      throw new FormInputError(
        `Choose the customer's ${productName(app)} organisation, or untick ${productName(app)}.`,
      );
    }
    apps.push({ product: app, sightingId, ...(plan !== undefined && { plan }) });
  }
  return apps;
}

/** ISO 3166-1 alpha-2 codes, named in English by the runtime for the country list. */
const COUNTRY_CODES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  );

export function countries(): { code: string; name: string }[] {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  );
}
