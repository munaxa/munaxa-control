'use client';

import { type ReactNode, startTransition, useActionState, useState } from 'react';

import { Alert, Button, Card, CardContent, Field, Input, Select } from '@munaxa/ui';

import { addAppsGuided, createCustomer } from '@/app/actions';
import { APP_SUMMARY, suggestSlug } from '@/lib/customer-setup';
import { productName } from '@/lib/format';
import {
  type AddTo,
  addBody,
  addState,
  APP_LABEL,
  type AppChoice,
  cloudApps,
  initialState,
  type PlanCard,
  setupBody,
  stepProblem,
  stepsFor,
  suggestOrganisation,
  ticked,
  WIZARD_APPS,
  type WizardApp,
  type WizardState,
} from '@/lib/wizard';

import { ProductMark } from './product-mark';

/**
 * New customer in five short steps (owner's mockups, 17 Dec 2026): who the customer is, which apps
 * and where each runs (the Munaxa cloud or their own server), the plan for each, the admin who is
 * invited by email, and a last look before anything is made. Nothing is created until the last
 * step, and then all of it at once.
 */
export function NewCustomerWizard({
  cards,
  cloud,
  countries,
  add,
}: {
  cards: readonly PlanCard[];
  /** Whether each app has a Munaxa cloud server set up in Control (App servers). */
  cloud: Readonly<Record<WizardApp, boolean>>;
  countries: readonly { code: string; name: string }[];
  /** Add an app (20 Dec 2026): the same steps for a customer who already exists. */
  add?: AddTo;
}): ReactNode {
  const first = add === undefined ? 0 : 1;
  const [step, setStep] = useState(first);
  const [state, setState] = useState<WizardState>(() =>
    add === undefined ? initialState() : addState(add),
  );
  const [shown, setShown] = useState<string | null>(null);
  const [result, submit, pending] = useActionState(
    add === undefined ? createCustomer : addAppsGuided,
    {},
  );
  const [key] = useState(() => crypto.randomUUID());

  const setApp = (app: WizardApp, change: Partial<AppChoice>) =>
    setState((s) => ({ ...s, apps: { ...s.apps, [app]: { ...s.apps[app], ...change } } }));

  const next = () => {
    const problem = stepProblem(step, state, cards);
    setShown(problem);
    if (problem !== null) return;
    if (step === 0) {
      // Suggestions from the name, kept if the operator has already typed their own.
      setState((s) => ({
        ...s,
        admin: {
          ...s.admin,
          organisation: s.admin.organisation || suggestOrganisation(s.customer.name),
          schoolName: s.admin.schoolName || s.customer.name.trim(),
          schoolCode: s.admin.schoolCode || suggestSlug(s.customer.name),
        },
      }));
    }
    if (step === 1) {
      // The first plan of each app picked for the operator; a trial when the plan has one.
      setState((s) => {
        const apps = { ...s.apps };
        for (const app of ticked(s)) {
          if (cards.some((c) => c.id === apps[app].planId)) continue;
          const first = cards.find((c) => c.product === app);
          if (first !== undefined)
            apps[app] = {
              ...apps[app],
              planId: first.id,
              start: first.trialDays > 0 && apps[app].where === 'CLOUD' ? 'TRIAL' : 'ACTIVE',
            };
        }
        return { ...s, apps };
      });
    }
    // The admin step is skipped when every app is on the customer's own server.
    setStep(step === 2 && cloudApps(state).length === 0 ? 4 : step + 1);
  };
  const back = () => {
    setShown(null);
    setStep(step === 4 && cloudApps(state).length === 0 ? 2 : step - 1);
  };

  return (
    <div className="flex flex-col gap-6">
      <Stepper step={step} adding={add !== undefined} />
      <Card>
        <CardContent className="flex flex-col gap-5 pt-6">
          {step === 0 && <CustomerStep state={state} setState={setState} countries={countries} />}
          {step === 1 && (
            <AppsStep state={state} setApp={setApp} cloud={cloud} held={add?.held ?? []} />
          )}
          {step === 2 && <PlansStep state={state} setApp={setApp} cards={cards} />}
          {step === 3 && (
            <AdminStep state={state} setState={setState} joins={add?.organisation ?? null} />
          )}
          {step === 4 && <CheckStep state={state} cards={cards} />}
          {shown !== null && (
            <Alert tone="warning" live="alert">
              {shown}
            </Alert>
          )}
          {result.error !== undefined && (
            <Alert tone="danger" live="alert">
              {result.error}
            </Alert>
          )}
        </CardContent>
      </Card>
      <div className="flex justify-between">
        {step > first ? (
          <Button variant="outline" onClick={back} disabled={pending}>
            ← Back
          </Button>
        ) : add !== undefined ? (
          <a href={`/customers/${add.customerId}`} className="text-sm underline underline-offset-4">
            Cancel
          </a>
        ) : (
          <span />
        )}
        {step < 4 ? (
          <Button onClick={next}>Next →</Button>
        ) : (
          <Button
            disabled={pending}
            onClick={() => {
              const data = new FormData();
              data.set('idempotencyKey', key);
              data.set(
                'payload',
                JSON.stringify(add === undefined ? setupBody(state) : addBody(state, add)),
              );
              if (add !== undefined) data.set('customerId', add.customerId);
              startTransition(() => submit(data));
            }}
          >
            {add !== undefined
              ? pending
                ? 'Adding…'
                : 'Add'
              : pending
                ? 'Creating…'
                : 'Create customer'}
          </Button>
        )}
      </div>
    </div>
  );
}

function Stepper({ step, adding }: { step: number; adding: boolean }): ReactNode {
  const steps = stepsFor(adding);
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card px-5 py-4">
      {steps.map(({ index: i, label }, n) => (
        <li
          key={label}
          className="wizard-step flex items-center gap-2 text-sm"
          data-state={i < step ? 'done' : i === step ? 'current' : 'todo'}
          {...(i === step && { 'aria-current': 'step' as const })}
        >
          <span className="wizard-dot inline-flex size-7 items-center justify-center rounded-full border border-border text-xs font-semibold text-muted-foreground">
            {i < step ? '✓' : n + 1}
          </span>
          <span className={i === step ? 'font-semibold' : 'text-muted-foreground'}>{label}</span>
          {n < steps.length - 1 && (
            <span
              aria-hidden
              className={`hidden h-px w-10 sm:block ${i < step ? 'bg-green-700' : 'bg-border'}`}
            />
          )}
        </li>
      ))}
    </ol>
  );
}

type SetState = (update: (s: WizardState) => WizardState) => void;

function CustomerStep({
  state,
  setState,
  countries,
}: {
  state: WizardState;
  setState: SetState;
  countries: readonly { code: string; name: string }[];
}): ReactNode {
  const set = (field: keyof WizardState['customer'], value: string) =>
    setState((s) => ({ ...s, customer: { ...s.customer, [field]: value } }));
  return (
    <>
      <StepTitle title="Who is the customer?" hint="The company or school you are selling to." />
      <Field label="Customer name" htmlFor="name" required>
        <Input
          id="name"
          value={state.customer.name}
          maxLength={200}
          onChange={(e) => set('name', e.currentTarget.value)}
          autoFocus
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Country" htmlFor="country">
          <Select
            id="country"
            value={state.customer.country}
            onChange={(e) => set('country', e.currentTarget.value)}
          >
            <option value="">Not recorded</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Contact email"
          htmlFor="contactEmail"
          hint="Who at the customer Munaxa talks to about the account."
        >
          <Input
            id="contactEmail"
            type="email"
            value={state.customer.contactEmail}
            onChange={(e) => set('contactEmail', e.currentTarget.value)}
          />
        </Field>
      </div>
      <Field
        label="Legal name"
        htmlFor="legalName"
        hint="Only if it differs from the name above, for contracts and invoices."
      >
        <Input
          id="legalName"
          value={state.customer.legalName}
          maxLength={300}
          onChange={(e) => set('legalName', e.currentTarget.value)}
        />
      </Field>
    </>
  );
}

function AppsStep({
  state,
  setApp,
  cloud,
  held,
}: {
  state: WizardState;
  setApp: (app: WizardApp, change: Partial<AppChoice>) => void;
  cloud: Readonly<Record<WizardApp, boolean>>;
  /** Apps the customer already has (Add an app): shown, not offered. */
  held: readonly WizardApp[];
}): ReactNode {
  return (
    <>
      <StepTitle
        title="Which Munaxa apps will they use?"
        hint="Tick each app, then choose where it runs."
      />
      <div className="grid gap-4 md:grid-cols-3">
        {WIZARD_APPS.map((app) => {
          const choice = state.apps[app];
          if (held.includes(app)) {
            return (
              <div
                key={app}
                className="flex flex-col gap-3 rounded-2xl border border-border p-4 opacity-60"
              >
                <span className="flex items-start gap-3">
                  <ProductMark product={app} size={44} />
                  <span className="flex-1">
                    <span className="block font-semibold">{productName(app)}</span>
                    <span className="block text-sm text-muted-foreground">Already has it</span>
                  </span>
                </span>
              </div>
            );
          }
          return (
            <div
              key={app}
              className="choice flex flex-col gap-3 rounded-2xl border border-border p-4"
              data-checked={choice.on}
            >
              <label className="flex cursor-pointer items-start gap-3">
                <ProductMark product={app} size={44} />
                <span className="flex-1">
                  <span className="block font-semibold">{productName(app)}</span>
                  <span className="block text-sm text-muted-foreground">{APP_SUMMARY[app]}</span>
                </span>
                <input
                  type="checkbox"
                  className="mt-1 size-5 accent-[#2b3a67]"
                  checked={choice.on}
                  onChange={(e) =>
                    setApp(app, {
                      on: e.currentTarget.checked,
                      ...(!cloud[app] && { where: 'OWN_SERVER' }),
                    })
                  }
                  aria-label={`${productName(app)}`}
                />
              </label>
              <fieldset className="segment" disabled={!choice.on}>
                <legend className="sr-only">Where {productName(app)} runs</legend>
                <label>
                  <input
                    type="radio"
                    className="sr-only"
                    name={`${app}-where`}
                    checked={choice.where === 'CLOUD'}
                    disabled={!choice.on || !cloud[app]}
                    onChange={() => setApp(app, { where: 'CLOUD' })}
                  />
                  Munaxa cloud
                </label>
                <label>
                  <input
                    type="radio"
                    className="sr-only"
                    name={`${app}-where`}
                    checked={choice.where === 'OWN_SERVER'}
                    disabled={!choice.on}
                    onChange={() => setApp(app, { where: 'OWN_SERVER', start: 'ACTIVE' })}
                  />
                  Their own server
                </label>
              </fieldset>
              {!cloud[app] && (
                <p className="text-xs text-muted-foreground">
                  {app === 'school'
                    ? 'No Munaxa cloud server for School in Settings yet: their own server only.'
                    : `Munaxa cloud: not ready yet for ${APP_LABEL[app]}. For a customer already using ${APP_LABEL[app]} in the cloud, create the customer, then use Add an app on their page.`}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
        Example: a customer uses <strong>Work in the Munaxa cloud</strong> and{' '}
        <strong>Docs on their own server</strong>. All their cloud apps share one Munaxa
        organisation, so their people sign in once.
      </p>
    </>
  );
}

const CONTRACT = [
  { months: 1, label: '1 month' },
  { months: 6, label: '6 months' },
  { months: 12, label: '1 year' },
] as const;

function PlansStep({
  state,
  setApp,
  cards,
}: {
  state: WizardState;
  setApp: (app: WizardApp, change: Partial<AppChoice>) => void;
  cards: readonly PlanCard[];
}): ReactNode {
  return (
    <>
      {ticked(state).map((app, index) => {
        const choice = state.apps[app];
        const own = choice.where === 'OWN_SERVER';
        const offered = cards.filter((c) => c.product === app);
        const card = offered.find((c) => c.id === choice.planId);
        return (
          <section
            key={app}
            className={`flex flex-col gap-4 ${index > 0 ? 'border-t border-border pt-6' : ''}`}
            aria-label={`${APP_LABEL[app]} plan`}
          >
            <h2 className="flex items-center gap-3 text-lg font-semibold">
              <ProductMark product={app} size={32} />
              {APP_LABEL[app]} · {own ? 'their own server' : 'Munaxa cloud'}
            </h2>
            {offered.length === 0 ? (
              <Alert tone="warning">
                There is no {productName(app)} plan on sale yet. Add one under Plans and prices,
                then come back.
              </Alert>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {offered.map((c) => (
                  <label
                    key={c.id}
                    className="choice flex cursor-pointer flex-col gap-1 rounded-2xl border border-border p-4"
                    data-checked={c.id === choice.planId}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{c.name}</span>
                      <input
                        type="radio"
                        name={`${app}-plan`}
                        className="size-4 accent-[#2b3a67]"
                        checked={c.id === choice.planId}
                        onChange={() =>
                          setApp(app, {
                            planId: c.id,
                            ...(c.trialDays <= 0 && { start: 'ACTIVE' as const }),
                          })
                        }
                      />
                    </span>
                    <span className="text-xl font-semibold">
                      {c.price ?? 'No price'}{' '}
                      <span className="text-sm font-normal text-muted-foreground">{c.per}</span>
                    </span>
                    {c.points.length > 0 && (
                      <ul className="list-disc ps-5 text-sm text-muted-foreground">
                        {c.points.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    )}
                  </label>
                ))}
              </div>
            )}
            {card !== undefined && (
              <div className="grid gap-4 md:grid-cols-2">
                <Segments
                  legend={own ? 'Licence' : 'Start with'}
                  name={`${app}-start`}
                  value={choice.start}
                  options={[
                    ...(card.trialDays > 0
                      ? [{ value: 'TRIAL', label: `${card.trialDays}-day free trial` }]
                      : []),
                    { value: 'ACTIVE', label: 'Paid from today' },
                  ]}
                  onChange={(v) => setApp(app, { start: v as 'TRIAL' | 'ACTIVE' })}
                />
                {choice.start === 'ACTIVE' ? (
                  <Segments
                    legend={own ? 'Licence length' : 'Contract'}
                    name={`${app}-months`}
                    value={String(choice.months)}
                    options={CONTRACT.map((o) => ({ value: String(o.months), label: o.label }))}
                    onChange={(v) => setApp(app, { months: Number(v) })}
                  />
                ) : (
                  <p className="self-end text-sm text-muted-foreground">
                    When the trial ends, Home asks you to make it paid and for how long.
                  </p>
                )}
                {!own && (choice.start === 'TRIAL' || choice.months > 1) && (
                  <>
                    <Segments
                      legend="How they pay"
                      name={`${app}-pays`}
                      value={choice.pays}
                      options={[
                        { value: 'MONTHLY', label: 'Every month' },
                        { value: 'UPFRONT', label: 'All at once' },
                      ]}
                      onChange={(v) => setApp(app, { pays: v as 'MONTHLY' | 'UPFRONT' })}
                    />
                    <p className="self-end text-sm text-muted-foreground">
                      {choice.pays === 'MONTHLY'
                        ? 'Each month shows on Home when it is late, with Payment received and Pause buttons.'
                        : 'Paid once for the whole contract.'}
                    </p>
                  </>
                )}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

function Segments({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}): ReactNode {
  return (
    <fieldset className="flex flex-col">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="segment">
        {options.map((o) => (
          <label key={o.value}>
            <input
              type="radio"
              className="sr-only"
              name={name}
              checked={o.value === value}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function AdminStep({
  state,
  setState,
  joins,
}: {
  state: WizardState;
  setState: SetState;
  /** Add an app: the customer's organisation, which new cloud apps join. */
  joins: string | null;
}): ReactNode {
  const set = (field: keyof WizardState['admin'], value: string) =>
    setState((s) => ({ ...s, admin: { ...s.admin, [field]: value } }));
  const school = state.apps.school.on && state.apps.school.where === 'CLOUD';
  return (
    <>
      <StepTitle
        title="Who runs it at the customer?"
        hint="Munaxa emails them an invitation to set a password. They then add their own people."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" htmlFor="firstName">
          <Input
            id="firstName"
            value={state.admin.firstName}
            maxLength={100}
            onChange={(e) => set('firstName', e.currentTarget.value)}
          />
        </Field>
        <Field label="Last name" htmlFor="lastName">
          <Input
            id="lastName"
            value={state.admin.lastName}
            maxLength={100}
            onChange={(e) => set('lastName', e.currentTarget.value)}
          />
        </Field>
      </div>
      <Field label="Email" htmlFor="adminEmail" required>
        <Input
          id="adminEmail"
          type="email"
          value={state.admin.email}
          onChange={(e) => set('email', e.currentTarget.value)}
        />
      </Field>
      {joins !== null ? (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
          The new app joins their Munaxa organisation <span className="font-mono">{joins}</span>, so
          their people sign in once.
        </p>
      ) : (
        <Field
          label="Organisation key"
          htmlFor="organisation"
          hint="Their one Munaxa organisation, shared by all their cloud apps. Lowercase letters, digits and -."
          required
        >
          <Input
            id="organisation"
            value={state.admin.organisation}
            maxLength={64}
            className="font-mono"
            onChange={(e) => set('organisation', e.currentTarget.value.toLowerCase())}
          />
        </Field>
      )}
      {school && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="School name" htmlFor="schoolName" required>
            <Input
              id="schoolName"
              value={state.admin.schoolName}
              maxLength={200}
              onChange={(e) => set('schoolName', e.currentTarget.value)}
            />
          </Field>
          <Field
            label="School code"
            htmlFor="schoolCode"
            hint="What staff type to sign in, e.g. al-noor."
            required
          >
            <Input
              id="schoolCode"
              value={state.admin.schoolCode}
              maxLength={64}
              className="font-mono"
              onChange={(e) => set('schoolCode', e.currentTarget.value.toLowerCase())}
            />
          </Field>
        </div>
      )}
    </>
  );
}

function CheckStep({
  state,
  cards,
}: {
  state: WizardState;
  cards: readonly PlanCard[];
}): ReactNode {
  const c = state.customer;
  return (
    <>
      <StepTitle
        title="Check and create"
        hint="Everything below is made together when you press the button below, or nothing is."
      />
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Customer</dt>
        <dd className="font-medium">
          {c.name}
          {c.contactEmail !== '' && (
            <span className="text-muted-foreground"> · {c.contactEmail}</span>
          )}
        </dd>
        {cloudApps(state).length > 0 && (
          <>
            <dt className="text-muted-foreground">Admin</dt>
            <dd>
              {[state.admin.firstName, state.admin.lastName].join(' ').trim() || 'Admin'} ·{' '}
              {state.admin.email} · organisation{' '}
              <span className="font-mono">{state.admin.organisation}</span>
            </dd>
          </>
        )}
      </dl>
      <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border">
        {ticked(state).map((app) => {
          const choice = state.apps[app];
          const card = cards.find((p) => p.id === choice.planId);
          const own = choice.where === 'OWN_SERVER';
          const length = CONTRACT.find((o) => o.months === choice.months)?.label ?? '';
          return (
            <li key={app} className="flex items-center gap-3 px-4 py-3">
              <ProductMark product={app} size={36} />
              <div className="flex-1 text-sm">
                <p className="font-medium">
                  {productName(app)} · {own ? 'their own server' : 'Munaxa cloud'}
                </p>
                <p className="text-muted-foreground">
                  {card?.name} ·{' '}
                  {choice.start === 'TRIAL'
                    ? `${card?.trialDays ?? 0}-day free trial`
                    : `${length}, paid ${!own && choice.months > 1 && choice.pays === 'MONTHLY' ? 'every month' : 'at once'}`}
                </p>
              </div>
              <p className="max-w-60 text-end text-xs text-muted-foreground">
                {own
                  ? 'You download one setup file for their IT team.'
                  : 'Made for them; the admin is emailed an invitation.'}
              </p>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function StepTitle({ title, hint }: { title: string; hint: string }): ReactNode {
  return (
    <div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
