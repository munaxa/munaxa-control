'use client';

import { type ReactNode, useState } from 'react';

import { Alert, Field, Grid, Input } from '@munaxa/ui';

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
