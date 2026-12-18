import type { ReactNode } from 'react';

import { Field, Textarea } from '@munaxa/ui';

import { pauseSubscription, recordPayment } from '@/app/actions';

import { LengthChoice, QuickAction } from './quick-action';

type Hidden = Readonly<Record<string, string | number>>;

/** "Payment received" (with "resume" when paused): a monthly payment, recorded by hand. */
export function PaymentButton({
  who,
  hidden,
  resume = false,
}: {
  who: string;
  hidden: Hidden;
  resume?: boolean;
}): ReactNode {
  return (
    <QuickAction
      action={recordPayment}
      label={resume ? 'Payment received, resume' : 'Payment received'}
      tone="good"
      title={`Payment received: ${who}`}
      description={
        resume
          ? 'Records the payment you received and resumes the app at once.'
          : 'Records the payment you received. Control takes no payments itself.'
      }
      confirmLabel="Record payment"
      hidden={hidden}
    >
      <LengthChoice
        legend="How many months they paid"
        options={[
          { months: 1, label: '1 month' },
          { months: 3, label: '3 months' },
          { months: 6, label: '6 months' },
        ]}
        defaultValue={1}
      />
    </QuickAction>
  );
}

/**
 * "Pause": only ever the operator's choice (owner, 17 Dec 2026); Control has no payment portal and
 * never pauses by itself.
 */
export function PauseButton({ who, hidden }: { who: string; hidden: Hidden }): ReactNode {
  return (
    <QuickAction
      action={pauseSubscription}
      label="Pause"
      tone="bad"
      title={`Pause: ${who}`}
      description="Their people can still sign in and read everything, but cannot change anything until you resume. Nothing is deleted."
      hidden={hidden}
    >
      <Field label="Why (kept in History)" htmlFor="pause-reason">
        <Textarea
          id="pause-reason"
          name="reason"
          rows={2}
          maxLength={500}
          defaultValue="Monthly payment not received."
        />
      </Field>
    </QuickAction>
  );
}
