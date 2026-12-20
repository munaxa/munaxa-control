/**
 * The emails Control sends itself: today only the reminders before a cancelled customer's data is
 * deleted (`deletions.service.ts`). One `send`, three transports:
 *
 * - **none**: nothing is sent and the reminder is recorded as not sent, so the portal shows who must
 *   be told another way. The default, and what local development and own-server Control run with.
 * - **resend**: Resend's `POST /emails` over HTTPS with an API key (`CONTROL_EMAIL_RESEND_API_KEY`
 *   from the secret bundle), as Identity and Docs send from the verified domain notify.munaxa.com.
 * - a test's own, given to `AppModule.with`.
 *
 * A transport never logs a body or a recipient.
 */
export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export interface Mailer {
  readonly name: string;
  /** `null` when sent; otherwise a short reason without the recipient or the body. */
  send(email: OutgoingEmail): Promise<string | null>;
}

export const MAILER = Symbol('Mailer');

export const noMailer: Mailer = {
  name: 'none',
  send: () => Promise.resolve('email is not configured on this Control'),
};

export function resendMailer(options: {
  readonly apiKey: string;
  readonly from: string;
  readonly fromName: string;
  readonly fetch?: typeof fetch;
}): Mailer {
  const post = options.fetch ?? fetch;
  return {
    name: 'resend',
    async send(email) {
      try {
        const response = await post('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            from: `${options.fromName} <${options.from}>`,
            to: [email.to],
            subject: email.subject,
            text: email.text,
            html: email.html,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        return response.ok ? null : `mail service answered ${response.status}`;
      } catch (error) {
        return `mail service unreachable (${error instanceof Error ? error.name : 'error'})`;
      }
    },
  };
}

/** Collects what would have been sent. For tests. */
export class MemoryMailer implements Mailer {
  readonly name = 'memory';
  readonly sent: OutgoingEmail[] = [];
  failNext = 0;
  send(email: OutgoingEmail): Promise<string | null> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      return Promise.resolve('simulated failure');
    }
    this.sent.push(email);
    return Promise.resolve(null);
  }
}
