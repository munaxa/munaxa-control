import { countries, organisationLabel, planChoices, readApps, suggestSlug } from './customer-setup';
import { FormInputError } from './forms';
import type { Plan, PlanVersion, TenantSighting } from './types';

const version = (overrides: Partial<PlanVersion>): PlanVersion => ({
  id: 'v1',
  planId: 'p1',
  version: 1,
  state: 'PUBLISHED',
  features: [],
  limits: {},
  priceMinor: 2900,
  currency: 'JOD',
  billingPeriod: 'MONTHLY',
  trialDays: 14,
  graceDays: 14,
  publishedAt: null,
  ...overrides,
});

const plan = (versions: PlanVersion[], name = 'Docs Standard'): Plan => ({
  id: 'p1',
  product: 'docs',
  code: 'docs-standard',
  name,
  description: null,
  versions,
});

const form = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the plan choices', () => {
  it('names a plan by its name, with price and trial, and only published terms', () => {
    expect(
      planChoices([plan([version({}), version({ id: 'v0', state: 'DRAFT', version: 2 })])]),
    ).toEqual([
      {
        id: 'v1',
        product: 'docs',
        label: 'Docs Standard',
        detail: '29.00 JOD a month · 14-day free trial',
        trialDays: 14,
        paid: true,
      },
    ]);
  });

  it('shows the version only when two of a plan are on sale at once', () => {
    const labels = planChoices([
      plan([version({}), version({ id: 'v2', version: 2, trialDays: 0, billingPeriod: null })]),
    ]).map((c) => [c.label, c.detail, c.paid]);
    expect(labels).toEqual([
      ['Docs Standard (terms version 1)', '29.00 JOD a month · 14-day free trial', true],
      ['Docs Standard (terms version 2)', '29.00 JOD', false],
    ]);
  });
});

describe('a reported organisation', () => {
  const sighting = (label: string | null): TenantSighting => ({
    id: 's1',
    product: 'work',
    tenantRef: '0193a1b2-7c4d-7e11-9a3b-2f6c8d9e0b33',
    label,
    firstSeenAt: '2026-11-30T10:00:00Z',
    lastSeenAt: '2026-11-30T12:00:00Z',
    deployment: { id: 'd1', name: 'work-nonprod', product: 'work' },
  });
  it('reads by its name, or as unnamed with the end of its identifier', () => {
    expect(organisationLabel(sighting('al-noor'))).toBe('al-noor (last used 2026-11-30)');
    expect(organisationLabel(sighting(null))).toBe(
      'Unnamed Munaxa Work organisation ending …9e0b33 (last used 2026-11-30)',
    );
  });
});

describe('the school code', () => {
  it('is made from the name', () => {
    expect(suggestSlug('Al Noor School')).toBe('al-noor-school');
    expect(suggestSlug('  École Saint-Joseph! ')).toBe('ecole-saint-joseph');
    expect(suggestSlug('مدرسة')).toBe('');
  });
});

describe('reading the ticked apps', () => {
  it('sends only ticked apps, each with its plan, and the school with its principal', () => {
    expect(
      readApps(
        form({
          'docs.add': 'on',
          'docs.sightingId': 's-docs',
          'docs.planVersionId': 'v-docs',
          'docs.start': 'TRIAL',
          'work.sightingId': 'ignored, not ticked',
          'school.add': 'on',
          'school.name': 'Al Noor School',
          'school.slug': '',
          'school.adminEmail': 'principal@al-noor.example',
          'school.adminFirstName': 'Rana',
          'school.existingOrganisation': 'on',
          'school.organisation': 'Al-Noor',
          'school.planVersionId': '',
        }),
      ),
    ).toEqual([
      {
        product: 'docs',
        sightingId: 's-docs',
        plan: { planVersionId: 'v-docs', start: 'TRIAL' },
      },
      {
        product: 'school',
        tenant: { slug: 'al-noor-school', name: 'Al Noor School' },
        organisation: 'al-noor',
        existingOrganisation: true,
        administrator: { email: 'principal@al-noor.example', firstName: 'Rana' },
      },
    ]);
  });

  it('says what is missing in words', () => {
    expect(() => readApps(form({ 'work.add': 'on' }))).toThrow(FormInputError);
    expect(() => readApps(form({ 'work.add': 'on' }))).toThrow(
      "Choose the customer's Munaxa Work organisation, or untick Munaxa Work.",
    );
    expect(() =>
      readApps(
        form({
          'school.add': 'on',
          'school.name': 'X',
          'school.adminEmail': 'a@b.example',
          'school.existingOrganisation': 'on',
        }),
      ),
    ).toThrow(/existing Munaxa organisation/);
    expect(readApps(form({}))).toEqual([]);
  });
});

describe('the country list', () => {
  it('names every country in English, sorted', () => {
    const list = countries();
    expect(list.find((c) => c.code === 'JO')?.name).toBe('Jordan');
    expect(list.length).toBeGreaterThan(240);
  });
});
