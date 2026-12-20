'use client';

import { type ReactNode, useState } from 'react';

import { Alert, Field, Grid, Input, Select } from '@munaxa/ui';

import { savePlan } from '@/app/actions';
import { currencyExponent } from '@/lib/format';

import { ActionForm } from './action-form';
import { PlanTermsFields } from './plan-terms-fields';

export interface PlanEditorStart {
  readonly planId?: string;
  readonly product?: string;
  readonly name?: string;
  readonly features: readonly string[];
  readonly limits: Readonly<Record<string, number | null>>;
  readonly priceMinor: number | null;
  readonly currency: string | null;
  readonly billingPeriod: 'MONTHLY' | 'YEARLY' | null;
  readonly trialDays: number;
  readonly graceDays: number;
  /** Catalogue keys the earlier terms had that the app no longer checks. */
  readonly dropped?: readonly string[];
}

/**
 * A plan in one form (owner pick "Build all seven", 20 Dec 2026): what it includes and its price,
 * then "Save and sell". Versions are Control's own bookkeeping and stay out of sight: the customers
 * who bought earlier terms keep them.
 */
export function PlanEditor({ start }: { start: PlanEditorStart }): ReactNode {
  const isNew = start.planId === undefined;
  const [product, setProduct] = useState(start.product ?? 'work');
  const price =
    start.priceMinor === null
      ? ''
      : String(start.priceMinor / 10 ** currencyExponent(start.currency ?? 'JOD'));
  return (
    <ActionForm action={savePlan} submitLabel="Save and sell">
      {isNew ? (
        <Grid cols={{ base: 1, md: 2 }}>
          <Field label="App" htmlFor="product" required>
            <Select
              id="product"
              name="product"
              required
              value={product}
              onChange={(e) => setProduct(e.currentTarget.value)}
            >
              <option value="work">Munaxa Work</option>
              <option value="docs">Munaxa Docs</option>
              <option value="school">Munaxa School</option>
            </Select>
          </Field>
          <Field label="Name" htmlFor="name" hint="What customers see, e.g. Work Business" required>
            <Input id="name" name="name" required maxLength={200} />
          </Field>
        </Grid>
      ) : (
        <>
          <input type="hidden" name="planId" value={start.planId} />
          <input type="hidden" name="product" value={product} />
        </>
      )}
      {start.dropped !== undefined && start.dropped.length > 0 && (
        <Alert tone="warning">
          Left out, because the app no longer checks them: {start.dropped.join(', ')}.
        </Alert>
      )}
      {/* `key` redraws the pickers when the app changes, so no other app's keys are sent. */}
      <PlanTermsFields
        key={product}
        product={product}
        initialFeatures={isNew ? [] : start.features}
        {...(!isNew && { initialLimits: start.limits })}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Price</legend>
        <Grid cols={{ base: 1, md: 3 }}>
          <Field label="Price" htmlFor="price" hint="For your records; Control charges nothing.">
            <Input
              id="price"
              name="price"
              inputMode="decimal"
              defaultValue={price}
              placeholder="149"
              className="max-w-40"
            />
          </Field>
          <Field label="Currency" htmlFor="currency">
            <Select id="currency" name="currency" defaultValue={start.currency ?? 'JOD'}>
              <option value="JOD">JOD</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </Select>
          </Field>
          <Field label="Per" htmlFor="billingPeriod">
            <Select
              id="billingPeriod"
              name="billingPeriod"
              defaultValue={start.billingPeriod ?? 'YEARLY'}
            >
              <option value="YEARLY">Year</option>
              <option value="MONTHLY">Month</option>
              <option value="">Agreed term</option>
            </Select>
          </Field>
          <Field label="Free trial (days)" htmlFor="trialDays" hint="0 for no free trial.">
            <Input
              id="trialDays"
              name="trialDays"
              type="number"
              min={0}
              max={365}
              step={1}
              defaultValue={String(start.trialDays)}
              className="max-w-40"
            />
          </Field>
          <Field
            label="Days to pay after it ends"
            htmlFor="graceDays"
            hint="The app keeps working this long while a renewal is paid."
          >
            <Input
              id="graceDays"
              name="graceDays"
              type="number"
              min={0}
              max={180}
              step={1}
              defaultValue={String(start.graceDays)}
              className="max-w-40"
            />
          </Field>
        </Grid>
      </fieldset>
      <p className="text-sm text-muted-foreground">
        {isNew
          ? 'Save and sell puts the plan on sale at once.'
          : 'Save and sell puts these terms on sale at once. Customers who bought the plan before keep what they bought.'}
      </p>
    </ActionForm>
  );
}
