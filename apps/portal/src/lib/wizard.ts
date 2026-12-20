/**
 * The five-step "New customer" (owner's mockups, 17 Dec 2026): what each step holds, whether it is
 * complete, and the one request it becomes (`POST /admin/customers/setup`). Pure, so it is tested
 * without a browser; the API checks everything again.
 */
import { formatMoney } from './format';
import { describeLimit, featureName, limitName } from './plan-catalogue';
import { suggestSlug } from './customer-setup';
import type { Plan } from './types';

export const WIZARD_APPS = ['docs', 'work', 'school'] as const;
export type WizardApp = (typeof WIZARD_APPS)[number];
export type Where = 'CLOUD' | 'OWN_SERVER';

export const STEPS = ['Customer', 'Apps', 'Plans', 'Admin', 'Check and create'] as const;

/**
 * "Add an app" (owner, 20 Dec 2026): the same steps as New customer, for a customer who already
 * exists. The customer step is skipped; its cloud apps join the organisation it already has.
 */
export interface AddTo {
  readonly customerId: string;
  readonly customerName: string;
  /** The customer's Munaxa organisation, when it has one: new cloud apps join it. */
  readonly organisation: string | null;
  /** The apps it already has: they cannot be added twice. */
  readonly held: readonly WizardApp[];
}

/** The steps shown: New customer has all five; Add an app starts at Apps. */
export const stepsFor = (adding: boolean): readonly { index: number; label: string }[] =>
  STEPS.map((label, index) => ({
    index,
    label: adding && index === 4 ? 'Check and add' : label,
  })).filter((s) => !adding || s.index > 0);

/** The wizard's start for Add an app: the customer and its organisation known. */
export const addState = (add: AddTo): WizardState => {
  const start = initialState();
  return {
    ...start,
    customer: { ...start.customer, name: add.customerName },
    admin: {
      ...start.admin,
      organisation: add.organisation ?? suggestOrganisation(add.customerName),
      schoolName: add.customerName,
      schoolCode: suggestSlug(add.customerName),
    },
  };
};

/** One plan the operator can sell, drawn as a card. */
export interface PlanCard {
  readonly id: string;
  readonly product: string;
  readonly name: string;
  /** "149.00 JOD", or null when the plan has no price. */
  readonly price: string | null;
  /** "a month", "a year" or "". */
  readonly per: string;
  readonly trialDays: number;
  /** Up to four lines: its limits, then its features. */
  readonly points: readonly string[];
}

const PER: Readonly<Record<string, string>> = { MONTHLY: 'a month', YEARLY: 'a year' };

/** The published versions of each plan, newest first within a plan. */
export function planCards(plans: readonly Plan[]): PlanCard[] {
  return plans.flatMap((plan) =>
    plan.versions
      .filter((v) => v.state === 'PUBLISHED')
      .sort((a, b) => b.version - a.version)
      .map((v, i, all) => {
        const limits = Object.entries(v.limits).map(
          ([key, value]) =>
            `${limitName(plan.product, key)}: ${describeLimit(plan.product, key, value)}`,
        );
        const features = v.features.map((f) => featureName(plan.product, f));
        return {
          id: v.id,
          product: plan.product,
          name: all.length > 1 && i > 0 ? `${plan.name} (older terms ${v.version})` : plan.name,
          price:
            v.priceMinor === null || v.currency === null
              ? null
              : formatMoney(v.priceMinor, v.currency),
          per: v.billingPeriod === null ? '' : (PER[v.billingPeriod] ?? ''),
          trialDays: v.trialDays,
          points: [...limits, ...features].slice(0, 4),
        };
      }),
  );
}

export interface AppChoice {
  readonly on: boolean;
  readonly where: Where;
  readonly planId: string;
  readonly start: 'TRIAL' | 'ACTIVE';
  readonly months: number;
  readonly pays: 'MONTHLY' | 'UPFRONT';
}

export interface WizardState {
  readonly customer: {
    readonly name: string;
    readonly country: string;
    readonly contactEmail: string;
    readonly legalName: string;
  };
  readonly apps: Readonly<Record<WizardApp, AppChoice>>;
  readonly admin: {
    readonly firstName: string;
    readonly lastName: string;
    readonly email: string;
    /** The customer's one Munaxa organisation, shared by its cloud apps. */
    readonly organisation: string;
    readonly schoolName: string;
    readonly schoolCode: string;
  };
}

export const emptyApp: AppChoice = {
  on: false,
  where: 'CLOUD',
  planId: '',
  start: 'ACTIVE',
  months: 12,
  pays: 'MONTHLY',
};

export const initialState = (): WizardState => ({
  customer: { name: '', country: 'JO', contactEmail: '', legalName: '' },
  apps: { docs: emptyApp, work: emptyApp, school: emptyApp },
  admin: {
    firstName: '',
    lastName: '',
    email: '',
    organisation: '',
    schoolName: '',
    schoolCode: '',
  },
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORGANISATION = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const SCHOOL_CODE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export const ticked = (state: WizardState): WizardApp[] =>
  WIZARD_APPS.filter((app) => state.apps[app].on);

export const cloudApps = (state: WizardState): WizardApp[] =>
  ticked(state).filter((app) => state.apps[app].where === 'CLOUD');

/** The organisation key suggested from the customer's name: "Petra Logistics" → "petra-logistics". */
export function suggestOrganisation(name: string): string {
  const slug = suggestSlug(name);
  return slug.length >= 3 ? slug : '';
}

/** What is missing before the operator can leave a step, in words, or null when it is complete. */
export function stepProblem(
  step: number,
  state: WizardState,
  cards: readonly PlanCard[],
): string | null {
  switch (step) {
    case 0:
      if (state.customer.name.trim() === '') return "Enter the customer's name.";
      if (state.customer.contactEmail.trim() !== '' && !EMAIL.test(state.customer.contactEmail))
        return 'The contact email does not look right.';
      return null;
    case 1:
      return ticked(state).length === 0 ? 'Tick at least one app.' : null;
    case 2:
      for (const app of ticked(state)) {
        const choice = state.apps[app];
        const card = cards.find((c) => c.id === choice.planId && c.product === app);
        if (card === undefined) return `Choose a plan for ${APP_LABEL[app]}.`;
        if (choice.start === 'TRIAL' && card.trialDays <= 0)
          return `${card.name} has no free trial: choose "Paid from today".`;
      }
      return null;
    case 3: {
      if (cloudApps(state).length === 0) return null;
      if (!EMAIL.test(state.admin.email.trim())) return "Enter the admin's email.";
      if (!ORGANISATION.test(state.admin.organisation))
        return 'The organisation key needs 3 to 64 lowercase letters, digits and "-".';
      if (state.apps.school.on && state.apps.school.where === 'CLOUD') {
        if (state.admin.schoolName.trim() === '') return "Enter the school's name.";
        if (!SCHOOL_CODE.test(state.admin.schoolCode))
          return 'The school code needs lowercase letters, digits and "-".';
      }
      return null;
    }
    default:
      return null;
  }
}

export const APP_LABEL: Readonly<Record<WizardApp, string>> = {
  docs: 'Docs',
  work: 'Work',
  school: 'School',
};

type Plain = Record<string, unknown>;

const optional = (value: string): string | undefined =>
  value.trim() === '' ? undefined : value.trim();

/** Add an app: the apps only, cloud ones joining the customer's organisation when it has one. */
export function addBody(state: WizardState, add: AddTo): { apps: Plain[] } {
  const joins = add.organisation !== null;
  return {
    apps: setupBody(state).apps.map((app) =>
      joins && app['kind'] !== 'OWN_SERVER'
        ? { ...app, organisation: add.organisation, existingOrganisation: true }
        : app,
    ),
  };
}

/** The request the last step sends. */
export function setupBody(state: WizardState): { customer: Plain; apps: Plain[] } {
  const c = state.customer;
  const customer: Plain = { name: c.name.trim() };
  if (optional(c.legalName) !== undefined) customer['legalName'] = optional(c.legalName);
  if (optional(c.country) !== undefined) customer['country'] = c.country.trim().toUpperCase();
  if (optional(c.contactEmail) !== undefined) customer['contactEmail'] = optional(c.contactEmail);

  const a = state.admin;
  const administrator: Plain = { email: a.email.trim() };
  if (optional(a.firstName) !== undefined) administrator['firstName'] = optional(a.firstName);
  if (optional(a.lastName) !== undefined) administrator['lastName'] = optional(a.lastName);

  const apps = ticked(state).map((app): Plain => {
    const choice = state.apps[app];
    const plan: Plain = { planVersionId: choice.planId, start: choice.start };
    // How they pay and for how long apply to a paid start; a trial is made paid later from Home.
    if (choice.start === 'ACTIVE') {
      plan['contractMonths'] = choice.months;
      plan['paymentSchedule'] =
        choice.where === 'OWN_SERVER' || choice.months === 1 ? 'UPFRONT' : choice.pays;
    } else if (choice.where === 'CLOUD') {
      plan['paymentSchedule'] = choice.pays;
    }
    if (choice.where === 'OWN_SERVER') return { product: app, kind: 'OWN_SERVER', plan };
    if (app === 'school') {
      return {
        product: 'school',
        tenant: { slug: a.schoolCode, name: a.schoolName.trim() },
        organisation: a.organisation,
        administrator,
        plan,
      };
    }
    return {
      product: app,
      kind: 'NEW_CLOUD',
      organisation: a.organisation,
      administrator,
      plan,
    };
  });
  return { customer, apps };
}

/**
 * The plans an app can change to (Change plan, 20 Dec 2026): each plan of the same app on sale
 * now, by its newest terms, without the one the customer is on.
 */
export function changeCards(
  plans: readonly Plan[],
  product: string,
  currentVersionId: string,
): PlanCard[] {
  const newest = new Set(
    plans
      .filter((p) => p.product === product)
      .flatMap((p) => {
        const onSale = p.versions
          .filter((v) => v.state === 'PUBLISHED')
          .sort((a, b) => b.version - a.version);
        return onSale.length === 0 ? [] : [onSale[0]!.id];
      }),
  );
  return planCards(plans)
    .filter((c) => newest.has(c.id) && c.id !== currentVersionId)
    .map((c) => ({ ...c, name: c.name.replace(/ \(older terms \d+\)$/, '') }));
}
