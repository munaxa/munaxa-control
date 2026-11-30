import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardContent, CardHeader, CardTitle, Page, PageHeader } from '@munaxa/ui';

export const metadata = { title: 'How Control works' };

/** The words Control uses, in plain language, for an operator on their first day. */
const TERMS: readonly { term: string; also?: string; meaning: string; where: string }[] = [
  {
    term: 'Customer',
    meaning: 'A company or school you sell to. One customer can use several Munaxa apps.',
    where: 'Customers',
  },
  {
    term: 'App',
    also: 'tenant',
    meaning:
      "The customer's own space inside Munaxa Docs, Work or School. Control links each one to its customer. Internally it has a long identifier; you never need to type it, because you pick the customer's organisation by name.",
    where: "The customer's page, under Apps",
  },
  {
    term: 'Plan',
    meaning:
      'A package you sell for one app, for example "Docs Standard": what is included, the price, and whether it has a free trial.',
    where: 'Plans',
  },
  {
    term: 'Plan version',
    meaning:
      "The plan's terms at one point in time. When you change a price or a limit, Control keeps the old terms for customers who already bought them and sells the new ones from then on. Day to day you can ignore versions: you choose a plan by its name.",
    where: "Plans, on each plan's page",
  },
  {
    term: 'Subscription',
    meaning:
      'One customer on one plan for one app, with a start, an end and a status: free trial, active, payment overdue, grace period, ended, suspended or cancelled. Without a subscription the customer cannot use the app.',
    where: "Subscriptions, and on the customer's page",
  },
  {
    term: 'Deployment',
    meaning:
      'A running copy of an app on AWS, for example docs-nonprod. It is set up once by the Munaxa team, together with the key it uses to ask Control what each customer may use. You do not need it to add customers.',
    where: 'Deployments',
  },
  {
    term: 'Activation and licence file',
    meaning:
      'Only for a customer who runs an app on their own server instead of the Munaxa cloud: their server shows an activation code, you paste it here, and Control gives back a licence file for that server.',
    where: 'Activations',
  },
];

const STEPS: readonly string[] = [
  "Press New customer and enter the customer's name.",
  "Tick the apps they use. For Docs and Work, choose their organisation from the list by its name. For School, enter the school's name and the principal's email: the school is created for you and the principal is invited.",
  'Choose a plan for each app, and whether it starts with the free trial or paid.',
  'Press Create customer. Everything is created together; if anything is wrong, nothing is created and the page says what to fix.',
];

export default function HelpPage(): ReactNode {
  return (
    <Page width="content">
      <PageHeader
        title="How Control works"
        description="Control is where Munaxa Group records who its customers are, which apps each one uses, and what they pay for. The apps ask Control what each customer may use."
      />
      <Card>
        <CardHeader>
          <CardTitle>Adding a customer</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-2 pl-5">
            {STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="mt-4 text-sm text-muted-foreground">
            A Docs or Work organisation appears in the list a minute after someone first signs in to
            it. If it is not there yet, create the customer without it and add the app later from
            the customer&apos;s page.{' '}
            <Link href="/customers/new" className="underline">
              Start a new customer
            </Link>
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>The words Control uses</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="flex flex-col gap-4">
            {TERMS.map((t) => (
              <div key={t.term}>
                <dt className="font-medium">
                  {t.term}
                  {t.also !== undefined && (
                    <span className="font-normal text-muted-foreground">
                      {' '}
                      (also called {t.also})
                    </span>
                  )}
                </dt>
                <dd className="text-sm">{t.meaning}</dd>
                <dd className="text-xs text-muted-foreground">Where: {t.where}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </Page>
  );
}
