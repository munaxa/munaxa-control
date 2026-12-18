'use client';

import { type ReactNode, startTransition, useActionState, useEffect, useState } from 'react';

import { Alert, Button, type ButtonVariant, Dialog } from '@munaxa/ui';

import type { FormState } from '@/app/actions';

type Action = (state: FormState, data: FormData) => Promise<FormState>;

/**
 * One button on a row or a card ("Payment received", "Pause", "Renew 1 year"). Every button asks
 * once before it changes anything (owner's mockups, 17 Dec 2026): it opens a small dialog that says
 * what will happen, holds any choice the action needs, and sends the form from there. The answer is
 * shown in the dialog; after a success the page behind it is already refreshed.
 *
 * Like `ActionForm`, it mints its `Idempotency-Key` when drawn, so a double click is one action.
 */
export function QuickAction({
  action,
  label,
  title,
  description,
  confirmLabel,
  variant = 'outline',
  tone,
  hidden,
  children,
}: {
  action: Action;
  label: string;
  title: string;
  description: string;
  confirmLabel?: string;
  variant?: ButtonVariant;
  /** `good` draws the button green (a payment), `bad` red (a pause). */
  tone?: 'good' | 'bad';
  /** The values the action needs, sent as hidden fields. */
  hidden: Readonly<Record<string, string | number>>;
  /** Choices shown in the dialog (a length, a reason). */
  children?: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [state, submit, pending] = useActionState(action, {});
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (state.message !== undefined && state.error === undefined) setKey(crypto.randomUUID());
  }, [state]);
  const done = state.message !== undefined && state.error === undefined;
  const toneClass =
    tone === 'good'
      ? 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100'
      : tone === 'bad'
        ? 'border-red-200 bg-white text-red-700 hover:bg-red-50'
        : '';
  const formId = `qa-${key}`;
  return (
    <>
      <Button size="sm" variant={variant} className={toneClass} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        description={description}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {done ? 'Close' : 'Cancel'}
            </Button>
            {!done && (
              <Button
                type="submit"
                form={formId}
                variant={tone === 'bad' ? 'destructive' : 'default'}
                disabled={pending}
              >
                {pending ? 'Working…' : (confirmLabel ?? label)}
              </Button>
            )}
          </div>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => submit(data));
          }}
        >
          <input type="hidden" name="idempotencyKey" value={key} />
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {!done && children}
          {state.error !== undefined && (
            <Alert tone="danger" live="alert">
              {state.error}
            </Alert>
          )}
          {done && (
            <Alert tone="success" live="status">
              {state.message}
            </Alert>
          )}
        </form>
      </Dialog>
    </>
  );
}

/** A choice of term lengths, as a row of segments. */
export function LengthChoice({
  name = 'months',
  options,
  defaultValue,
  legend,
}: {
  name?: string;
  options: readonly { months: number; label: string }[];
  defaultValue: number;
  legend: string;
}): ReactNode {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="segment">
        {options.map((o) => (
          <label key={o.months}>
            <input
              type="radio"
              name={name}
              value={o.months}
              defaultChecked={o.months === defaultValue}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
