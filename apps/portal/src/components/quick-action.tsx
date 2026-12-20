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
  wide = false,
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
  /** A wider dialog, for plan cards. */
  wide?: boolean;
  /** Choices shown in the dialog (a length, a reason). */
  children?: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const toneClass =
    tone === 'good'
      ? 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100'
      : tone === 'bad'
        ? 'border-red-200 bg-white text-red-700 hover:bg-red-50'
        : '';
  return (
    <>
      <Button size="sm" variant={variant} className={toneClass} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ActionDialog
        open={open}
        onClose={() => setOpen(false)}
        action={action}
        title={title}
        description={description}
        confirmLabel={confirmLabel ?? label}
        {...(tone !== undefined && { tone })}
        hidden={hidden}
        wide={wide}
      >
        {children}
      </ActionDialog>
    </>
  );
}

/**
 * The dialog behind a button or a menu item: says what will happen, holds the choices, and sends
 * the form from there. Opened and closed by its owner. With no `action` it only shows (a list).
 */
export function ActionDialog({
  open,
  onClose,
  action,
  title,
  description,
  confirmLabel,
  tone,
  hidden = {},
  wide = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  action?: Action;
  title: string;
  description: string;
  confirmLabel?: string;
  tone?: 'good' | 'bad';
  hidden?: Readonly<Record<string, string | number>>;
  wide?: boolean;
  children?: ReactNode;
}): ReactNode {
  const [state, submit, pending] = useActionState(action ?? noAction, {});
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (state.message !== undefined && state.error === undefined) setKey(crypto.randomUUID());
  }, [state]);
  const done = state.message !== undefined && state.error === undefined;
  const formId = `qa-${key}`;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      {...(wide && { className: 'max-w-3xl' })}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {done || action === undefined ? 'Close' : 'Cancel'}
          </Button>
          {!done && action !== undefined && (
            <Button
              type="submit"
              form={formId}
              variant={tone === 'bad' ? 'destructive' : 'default'}
              disabled={pending}
            >
              {pending ? 'Working…' : (confirmLabel ?? 'Save')}
            </Button>
          )}
        </div>
      }
    >
      <form
        id={formId}
        className="flex max-h-[65vh] flex-col gap-3 overflow-y-auto"
        onSubmit={(event) => {
          event.preventDefault();
          if (action === undefined) return;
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
  );
}

const noAction: Action = () => Promise.resolve({});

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
