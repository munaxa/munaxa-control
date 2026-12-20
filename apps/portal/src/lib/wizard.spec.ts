import { describe, expect, it } from 'vitest';

import type { Plan } from './types';
import {
  initialState,
  planCards,
  setupBody,
  stepProblem,
  suggestOrganisation,
  type WizardState,
} from './wizard';

const plan = (product: string, id: string, trialDays = 30): Plan => ({
  id: `p-${id}`,
  product,
  code: id,
  name: `${product} ${id}`,
  description: null,
  versions: [
    {
      id,
      planId: `p-${id}`,
      version: 1,
      state: 'PUBLISHED',
      features: [],
      limits: {},
      priceMinor: 149_000,
      currency: 'JOD',
      billingPeriod: 'MONTHLY',
      trialDays,
      graceDays: 14,
      publishedAt: null,
    },
  ],
});

const cards = planCards([plan('work', 'w1'), plan('docs', 'd1', 0), plan('school', 's1')]);

const petra = (): WizardState => {
  const s = initialState();
  return {
    customer: { ...s.customer, name: 'Petra Logistics', contactEmail: 'it@petra.jo' },
    apps: {
      work: { on: true, where: 'CLOUD', planId: 'w1', start: 'TRIAL', months: 12, pays: 'MONTHLY' },
      docs: {
        on: true,
        where: 'OWN_SERVER',
        planId: 'd1',
        start: 'ACTIVE',
        months: 12,
        pays: 'MONTHLY',
      },
      school: s.apps.school,
    },
    admin: {
      ...s.admin,
      email: 'rami@petra.jo',
      firstName: 'Rami',
      organisation: 'petra-logistics',
    },
  };
};

describe('New customer steps', () => {
  it('draws a plan as a card with its price', () => {
    expect(cards[0]).toMatchObject({ name: 'work w1', price: '149 JOD', per: 'a month' });
  });

  it('suggests the organisation key from the name', () => {
    expect(suggestOrganisation('Petra Logistics')).toBe('petra-logistics');
    expect(suggestOrganisation('A')).toBe('');
  });

  it('says what is missing on each step', () => {
    const s = initialState();
    expect(stepProblem(0, s, cards)).toBe("Enter the customer's name.");
    expect(stepProblem(1, petra(), cards)).toBeNull();
    expect(stepProblem(1, { ...s, customer: petra().customer }, cards)).toBe(
      'Tick at least one app.',
    );
    const noTrial = petra();
    const docsTrial = {
      ...noTrial,
      apps: { ...noTrial.apps, docs: { ...noTrial.apps.docs, start: 'TRIAL' as const } },
    };
    expect(stepProblem(2, docsTrial, cards)).toBe(
      'docs d1 has no free trial: choose "Paid from today".',
    );
    expect(
      stepProblem(3, { ...petra(), admin: { ...petra().admin, organisation: 'P' } }, cards),
    ).toMatch(/organisation key/);
    expect(stepProblem(3, petra(), cards)).toBeNull();
  });

  it('needs no admin when every app is on their own server', () => {
    const s = petra();
    const own = {
      ...s,
      apps: { ...s.apps, work: { ...s.apps.work, where: 'OWN_SERVER' as const } },
      admin: initialState().admin,
    };
    expect(stepProblem(3, own, cards)).toBeNull();
  });

  it('becomes one setup request: cloud Work made for them, Docs on their own server', () => {
    expect(setupBody(petra())).toEqual({
      customer: { name: 'Petra Logistics', country: 'JO', contactEmail: 'it@petra.jo' },
      apps: [
        {
          product: 'docs',
          kind: 'OWN_SERVER',
          plan: {
            planVersionId: 'd1',
            start: 'ACTIVE',
            contractMonths: 12,
            paymentSchedule: 'UPFRONT',
          },
        },
        {
          product: 'work',
          kind: 'NEW_CLOUD',
          organisation: 'petra-logistics',
          administrator: { email: 'rami@petra.jo', firstName: 'Rami' },
          plan: { planVersionId: 'w1', start: 'TRIAL', paymentSchedule: 'MONTHLY' },
        },
      ],
    });
  });

  it('sends a cloud school with its name and code in the same organisation', () => {
    const s = petra();
    const body = setupBody({
      ...s,
      apps: {
        docs: initialState().apps.docs,
        work: initialState().apps.work,
        school: {
          on: true,
          where: 'CLOUD',
          planId: 's1',
          start: 'ACTIVE',
          months: 1,
          pays: 'MONTHLY',
        },
      },
      admin: { ...s.admin, schoolName: 'Al Noor', schoolCode: 'al-noor' },
    });
    expect(body.apps).toEqual([
      {
        product: 'school',
        tenant: { slug: 'al-noor', name: 'Al Noor' },
        organisation: 'petra-logistics',
        administrator: { email: 'rami@petra.jo', firstName: 'Rami' },
        plan: {
          planVersionId: 's1',
          start: 'ACTIVE',
          contractMonths: 1,
          paymentSchedule: 'UPFRONT',
        },
      },
    ]);
  });
});

describe('Change plan', () => {
  it('offers the newest terms of every other plan of the same app', async () => {
    const { changeCards } = await import('./wizard');
    const v = (id: string, version: number, state: 'PUBLISHED' | 'RETIRED' | 'DRAFT') => ({
      id,
      planId: 'p',
      version,
      state,
      features: [],
      limits: {},
      priceMinor: null,
      currency: null,
      billingPeriod: 'MONTHLY' as const,
      trialDays: 0,
      graceDays: 14,
      publishedAt: null,
    });
    const plans = [
      {
        id: 'a',
        product: 'work',
        code: 'a',
        name: 'Work A',
        description: null,
        versions: [v('a1', 1, 'PUBLISHED'), v('a2', 2, 'PUBLISHED'), v('a3', 3, 'DRAFT')],
      },
      {
        id: 'b',
        product: 'work',
        code: 'b',
        name: 'Work B',
        description: null,
        versions: [v('b1', 1, 'RETIRED'), v('b2', 2, 'PUBLISHED')],
      },
      {
        id: 'c',
        product: 'docs',
        code: 'c',
        name: 'Docs C',
        description: null,
        versions: [v('c1', 1, 'PUBLISHED')],
      },
    ];
    expect(changeCards(plans, 'work', 'b2').map((c) => [c.id, c.name])).toEqual([['a2', 'Work A']]);
    expect(changeCards(plans, 'work', 'a1').map((c) => c.id)).toEqual(['a2', 'b2']);
  });
});

describe('Add an app', () => {
  it('joins the cloud apps to the organisation the customer has, never an own-server one', async () => {
    const { addBody, addState, stepsFor } = await import('./wizard');
    const add = {
      customerId: 'c1',
      customerName: 'Petra Logistics',
      organisation: 'petra',
      held: [],
    };
    expect(addState(add).admin.organisation).toBe('petra');
    const apps = addBody(petra(), add).apps;
    expect(apps.find((a) => a['product'] === 'work')).toMatchObject({
      organisation: 'petra',
      existingOrganisation: true,
    });
    expect(apps.find((a) => a['product'] === 'docs')).not.toHaveProperty('existingOrganisation');
    expect(stepsFor(true).map((s) => s.label)).not.toContain('Customer');
  });

  it('makes a new organisation when the customer has none', async () => {
    const { addBody } = await import('./wizard');
    const add = { customerId: 'c1', customerName: 'Petra', organisation: null, held: [] };
    expect(addBody(petra(), add).apps.some((a) => 'existingOrganisation' in a)).toBe(false);
  });
});
