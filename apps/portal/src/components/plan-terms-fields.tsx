'use client';

import { type ReactNode, useState } from 'react';

import { Alert, Field, Grid, Input, Select } from '@munaxa/ui';

import {
  type CatalogueLimit,
  catalogueFor,
  limitField,
  unlimitedField,
} from '@/lib/plan-catalogue';

const boxClass =
  'mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40';

/**
 * A plan version's features and limits, picked from what the product checks: a tick box per
 * feature with what it unlocks, and a number (or Unlimited) per limit. Nothing is typed as a key.
 */
export function PlanTermsFields({
  product,
  initialFeatures = [],
  initialLimits,
}: {
  product: string;
  initialFeatures?: readonly string[];
  /** In the unit each limit is entered in; `null` is unlimited. Missing keys use the defaults. */
  initialLimits?: Readonly<Record<string, number | null>>;
}): ReactNode {
  const catalogue = catalogueFor(product);
  if (catalogue === undefined)
    return <Alert tone="danger">Control has no feature list for {product}.</Alert>;
  const picked = new Set(initialFeatures);

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Features</legend>
        <p className="text-sm text-muted-foreground">
          Always included on every plan: {catalogue.alwaysIncluded}
        </p>
        {catalogue.note !== undefined && <Alert tone="warning">{catalogue.note}</Alert>}
        <div className="grid gap-2 md:grid-cols-2">
          {catalogue.features.map((feature) => (
            <label
              key={feature.key}
              className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm hover:bg-muted/40"
            >
              <input
                type="checkbox"
                name="features"
                value={feature.key}
                defaultChecked={picked.has(feature.key)}
                className={boxClass}
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium text-foreground">{feature.name}</span>
                <span className="text-muted-foreground">{feature.description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Limits</legend>
        <Grid cols={{ base: 1, md: 2 }}>
          {catalogue.limits.map((limit) => (
            <LimitInput
              key={limit.key}
              limit={limit}
              initial={
                initialLimits !== undefined && limit.key in initialLimits
                  ? (initialLimits[limit.key] ?? null)
                  : limit.defaultValue
              }
            />
          ))}
        </Grid>
      </fieldset>
    </div>
  );
}

function LimitInput({
  limit,
  initial,
}: {
  limit: CatalogueLimit;
  initial: number | null;
}): ReactNode {
  const [unlimited, setUnlimited] = useState(initial === null);
  const id = `limit-${limit.key.replace(/[^a-z0-9]/g, '-')}`;
  const unit = limit.unit === 'count' ? undefined : 'GB';
  return (
    <Field
      label={unit === undefined ? limit.name : `${limit.name} (${unit})`}
      htmlFor={id}
      hint={limit.description}
    >
      <div className="flex items-center gap-3">
        <Input
          id={id}
          name={limitField(limit.key)}
          type="number"
          min={0}
          step={limit.unit === 'bytes' ? 'any' : 1}
          inputMode={limit.unit === 'bytes' ? 'decimal' : 'numeric'}
          defaultValue={initial ?? limit.defaultValue ?? ''}
          disabled={unlimited}
          required={!unlimited}
          className="max-w-40"
        />
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            name={unlimitedField(limit.key)}
            checked={unlimited}
            onChange={(e) => setUnlimited(e.currentTarget.checked)}
            className={boxClass}
          />
          Unlimited
        </label>
      </div>
    </Field>
  );
}

/** Price, billing, trial and grace for a new version. Shared by New plan and Draft a new version. */
export function PlanCommercialFields(): ReactNode {
  return (
    <Grid cols={{ base: 1, md: 3 }}>
      <Field
        label="List price (minor units)"
        htmlFor="priceMinor"
        hint="Informational, nothing here charges. In the smallest unit: 1 JOD = 1000, 1 USD = 100."
      >
        <Input
          id="priceMinor"
          name="priceMinor"
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
        />
      </Field>
      <Field label="Currency" htmlFor="currency">
        <Select id="currency" name="currency" defaultValue="JOD">
          <option value="JOD">JOD</option>
          <option value="USD">USD</option>
          <option value="EUR">EUR</option>
          <option value="">None</option>
        </Select>
      </Field>
      <Field label="Billing period" htmlFor="billingPeriod">
        <Select id="billingPeriod" name="billingPeriod" defaultValue="YEARLY">
          <option value="MONTHLY">Monthly</option>
          <option value="YEARLY">Yearly</option>
          <option value="">Bespoke term</option>
        </Select>
      </Field>
      <Field label="Trial days" htmlFor="trialDays">
        <Input
          id="trialDays"
          name="trialDays"
          type="number"
          min={0}
          max={365}
          step={1}
          defaultValue="0"
        />
      </Field>
      <Field label="Grace days" htmlFor="graceDays">
        <Input
          id="graceDays"
          name="graceDays"
          type="number"
          min={0}
          max={180}
          step={1}
          defaultValue="14"
        />
      </Field>
    </Grid>
  );
}

/** New plan: the product picked first, then that product's features and limits. */
export function NewPlanFields(): ReactNode {
  const [product, setProduct] = useState('work');
  return (
    <div className="flex flex-col gap-3">
      <Field label="Product" htmlFor="product" required>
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
      <Field label="Name" htmlFor="name" hint="What you call it, e.g. Work Business" required>
        <Input id="name" name="name" required maxLength={200} />
      </Field>
      <Field label="Code" htmlFor="code" hint="Short lowercase id, e.g. business" required>
        <Input id="code" name="code" required pattern="[a-z][a-z0-9._\-]*" maxLength={64} />
      </Field>
      <Field label="Description" htmlFor="description">
        <Input id="description" name="description" maxLength={2000} />
      </Field>
      {/* `key` redraws the pickers when the product changes, so no other product's keys are sent. */}
      <PlanTermsFields key={product} product={product} />
      <PlanCommercialFields />
    </div>
  );
}
