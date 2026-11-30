'use client';

import {
  type ReactNode,
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from 'react';

import { Alert, Button, Input } from '@munaxa/ui';

import type { FormState } from '@/app/actions';

/**
 * A form posting to a server action, showing the API's answer in place.
 *
 * It mints its `Idempotency-Key` once, when drawn, and sends it with every submission of that form
 * — so a double click or a retried submit is one action, and drawing the form again (after a
 * success) is a new one.
 */
export function ActionForm({
  action,
  submitLabel,
  children,
  tone = 'primary',
  confirm,
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  submitLabel: string;
  children?: ReactNode;
  tone?: 'primary' | 'destructive' | 'outline';
  confirm?: string;
}): ReactNode {
  const [state, submit, pending] = useActionState(action, {});
  const [key, setKey] = useState(() => crypto.randomUUID());
  const form = useRef<HTMLFormElement>(null);
  // Cleared after a success only: a refused form keeps what the operator typed, to correct it.
  useEffect(() => {
    if (state.message !== undefined && state.error === undefined) {
      form.current?.reset();
      // A form still on screen after a success is a new action next time, with a new key.
      setKey(crypto.randomUUID());
    }
  }, [state]);

  return (
    <form
      ref={form}
      action={submit}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        // Submitted here rather than by React's form action, which empties every field even when
        // the API refuses the request.
        event.preventDefault();
        if (confirm !== undefined && !window.confirm(confirm)) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <input type="hidden" name="idempotencyKey" value={key} />
      {children}
      {state.error !== undefined && (
        <Alert tone="danger" live="alert">
          {state.error}
        </Alert>
      )}
      {state.message !== undefined && (
        <Alert tone={state.secret === undefined ? 'success' : 'warning'} live="status">
          {state.message}
        </Alert>
      )}
      {state.secret !== undefined && (
        <Input
          readOnly
          value={state.secret}
          aria-label="New credential"
          className="font-mono"
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <div>
        <Button type="submit" variant={tone === 'primary' ? 'default' : tone} disabled={pending}>
          {pending ? 'Working…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
