'use client';

import { type ReactNode, useState } from 'react';

import { Alert, Field, Input, Select } from '@munaxa/ui';

import {
  APP_SUMMARY,
  type App,
  organisationLabel,
  type PlanChoice,
  suggestSlug,
} from '@/lib/customer-setup';
import { productName } from '@/lib/format';
import type { TenantSighting } from '@/lib/types';

const ORGANISATION_KEY = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

const CHECKBOX =
  'mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40';

/**
 * Tick the apps the customer takes; for each, say which of its organisations it is (Docs, Work) or
 * describe the new school (School), and pick a plan. No identifier is ever typed: Docs and Work
 * organisations are picked by name from what the products reported.
 */
export function AppPicker({
  apps,
  plans,
  sightings,
  schoolDeployments,
  organisations = [],
}: {
  /** The apps that can still be added (the customer's existing ones are left out). */
  apps: readonly App[];
  plans: readonly PlanChoice[];
  sightings: readonly TenantSighting[];
  schoolDeployments: readonly { id: string; name: string }[];
  /** The organisation names this customer's linked Docs and Work reported. */
  organisations?: readonly string[];
}): ReactNode {
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [picked, setPicked] = useState<Record<string, string>>({});
  if (apps.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        This customer already has Docs, Work and School.
      </p>
    );
  }
  // A school can join only an organisation this customer's Docs or Work reported: those already
  // linked, and those picked on this form. The server checks the same.
  const joinable = [
    ...new Set(
      [
        ...organisations,
        ...(['docs', 'work'] as const)
          .filter((app) => ticked[app] === true)
          .map((app) => sightings.find((s) => s.id === picked[app])?.label ?? null)
          .filter((label): label is string => label !== null),
      ]
        // Only names that are organisation keys (Docs reports its organisation's key; a free-text
        // name could never be one), compared as the server compares them.
        .map((label) => label.toLowerCase())
        .filter((label) => ORGANISATION_KEY.test(label)),
    ),
  ];
  return (
    <div className="flex flex-col gap-4">
      {apps.map((app) => {
        const offered = sightings.filter((s) => s.product === app);
        const unavailable =
          app === 'school' ? schoolDeployments.length === 0 : offered.length === 0;
        return (
          <fieldset key={app} className="flex flex-col gap-3 rounded-md border border-border p-4">
            <legend className="sr-only">{productName(app)}</legend>
            <label className="inline-flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                name={`${app}.add`}
                className={CHECKBOX}
                disabled={unavailable}
                checked={ticked[app] === true}
                onChange={(e) => setTicked({ ...ticked, [app]: e.currentTarget.checked })}
              />
              <span>
                <span className="font-medium">{productName(app)}</span>
                <span className="block text-sm text-muted-foreground">{APP_SUMMARY[app]}</span>
              </span>
            </label>
            {unavailable && (
              <p className="text-sm text-muted-foreground">
                {app === 'school'
                  ? 'Not available yet: Munaxa School is not set up in Control (Deployments).'
                  : `No new ${productName(app)} organisation has been seen yet. One appears here a minute after someone first signs in to it in ${productName(app)}; then add ${productName(app)} from the customer's page.`}
              </p>
            )}
            {ticked[app] === true && (
              <div className="flex flex-col gap-3 border-l-2 border-border pl-4">
                {app === 'school' ? (
                  <SchoolFields deployments={schoolDeployments} joinable={joinable} />
                ) : (
                  <Field
                    label={`Which ${productName(app)} organisation is theirs?`}
                    htmlFor={`${app}-sighting`}
                    hint={`Organisations ${productName(app)} has seen that no customer has yet, by name. Not in the list? Someone has to sign in to it once first.`}
                    required
                  >
                    <Select
                      id={`${app}-sighting`}
                      name={`${app}.sightingId`}
                      required
                      value={picked[app] ?? ''}
                      onChange={(e) => setPicked({ ...picked, [app]: e.currentTarget.value })}
                    >
                      <option value="" disabled>
                        Choose…
                      </option>
                      {offered.map((s) => (
                        <option key={s.id} value={s.id}>
                          {organisationLabel(s)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <PlanFields app={app} plans={plans.filter((p) => p.product === app)} />
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

function PlanFields({ app, plans }: { app: App; plans: readonly PlanChoice[] }): ReactNode {
  const [planId, setPlanId] = useState(plans[0]?.id ?? '');
  const plan = plans.find((p) => p.id === planId);
  if (plans.length === 0) {
    return (
      <Alert tone="warning">
        There is no plan for {productName(app)} on sale yet, so no subscription is started. Add one
        under Plans, then start it from the customer&apos;s page.
      </Alert>
    );
  }
  return (
    <>
      <Field
        label="Plan"
        htmlFor={`${app}-plan`}
        hint="What the customer buys. The subscription starts as soon as the app is linked."
      >
        <Select
          id={`${app}-plan`}
          name={`${app}.planVersionId`}
          value={planId}
          onChange={(e) => setPlanId(e.currentTarget.value)}
        >
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.detail === '' ? '' : ` · ${p.detail}`}
            </option>
          ))}
          <option value="">Decide later (no subscription yet)</option>
        </Select>
      </Field>
      {plan !== undefined && (
        <Field label="Start with" htmlFor={`${app}-start`}>
          <Select
            id={`${app}-start`}
            name={`${app}.start`}
            key={plan.id}
            defaultValue={plan.trialDays > 0 ? 'TRIAL' : 'ACTIVE'}
          >
            {plan.trialDays > 0 && (
              <option value="TRIAL">The free trial ({plan.trialDays} days)</option>
            )}
            {plan.paid && <option value="ACTIVE">Paid, from today</option>}
          </Select>
        </Field>
      )}
    </>
  );
}

function SchoolFields({
  deployments,
  joinable,
}: {
  deployments: readonly { id: string; name: string }[];
  /** The customer's organisations the school may join; empty when it can only have its own. */
  joinable: readonly string[];
}): ReactNode {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string | null>(null);
  const [ticked, setJoins] = useState(false);
  // Unticking Docs or Work takes the choice away with it (review M2).
  const joins = ticked && joinable.length > 0;
  return (
    <>
      <Field label="School name" htmlFor="school-name" required>
        <Input
          id="school-name"
          name="school.name"
          required
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
      </Field>
      <Field
        label="School code"
        htmlFor="school-slug"
        hint="Short, lowercase, what staff type when they sign in. Filled in from the name; change it if you like."
        required
      >
        <Input
          id="school-slug"
          name="school.slug"
          required
          maxLength={64}
          pattern="[a-z0-9](?:[a-z0-9\-]{0,62}[a-z0-9])?"
          value={slug ?? suggestSlug(name)}
          onChange={(e) => setSlug(e.currentTarget.value)}
        />
      </Field>
      <Field
        label="Principal's email"
        htmlFor="school-email"
        hint="The principal gets an email invitation to sign in."
        required
      >
        <Input id="school-email" name="school.adminEmail" type="email" required maxLength={254} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Principal's first name" htmlFor="school-first">
          <Input id="school-first" name="school.adminFirstName" maxLength={100} />
        </Field>
        <Field label="Principal's last name" htmlFor="school-last">
          <Input id="school-last" name="school.adminLastName" maxLength={100} />
        </Field>
      </div>
      {joinable.length > 0 && (
        <label className="inline-flex cursor-pointer items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="school.existingOrganisation"
            className={CHECKBOX}
            checked={joins}
            onChange={(e) => setJoins(e.currentTarget.checked)}
          />
          <span>
            Put the school in the same Munaxa organisation as this customer&apos;s Docs or Work, so
            its people keep one account.
          </span>
        </label>
      )}
      {joins && (
        <Field
          label="Which organisation"
          htmlFor="school-organisation-join"
          hint="The name the customer's Docs or Work reported for its organisation."
          required
        >
          <Select id="school-organisation-join" name="school.organisation" required>
            {joinable.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {deployments.length > 1 && (
        <Field
          label="Which School system serves it"
          htmlFor="school-deployment"
          hint="There is more than one; pick the one for this customer."
          required
        >
          <Select id="school-deployment" name="school.deploymentId" required>
            {deployments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {!joins && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">More options</summary>
          <div className="mt-3">
            <Field
              label="Name of the school's own Munaxa organisation"
              htmlFor="school-organisation"
              hint="Leave empty to name it like the school code."
            >
              <Input
                id="school-organisation"
                name="school.organisation"
                maxLength={64}
                pattern="[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]"
              />
            </Field>
          </div>
        </details>
      )}
    </>
  );
}
