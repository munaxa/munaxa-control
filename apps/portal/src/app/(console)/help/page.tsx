import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardContent, CardHeader, CardTitle, Page, PageHeader } from '@munaxa/ui';

export const metadata = { title: 'Help' };

/** The words Control uses, in plain language, for an operator on their first day. */
const TERMS: readonly { term: string; also?: string; meaning: string; where: string }[] = [
  {
    term: 'Customer',
    meaning: 'A company or school you sell to. One customer can use several Munaxa apps.',
    where: 'Customers',
  },
  {
    term: 'App',
    meaning:
      "The customer's own space inside Munaxa Docs, Work or School, in the Munaxa cloud or on their own server. Control makes it for them when you add the customer; you never type an identifier.",
    where: "The customer's page, under Apps",
  },
  {
    term: 'Plan',
    meaning:
      'A package you sell for one app, for example "Docs Standard": what is included, the price, and whether it has a free trial.',
    where: 'Plans and prices',
  },
  {
    term: 'Save and sell',
    meaning:
      'How you change a plan: edit what it includes or its price and press Save and sell. The new terms are on sale at once; customers who bought the plan before keep what they bought. Stop selling takes a plan off sale; those who have it keep it.',
    where: 'Plans and prices',
  },
  {
    term: 'Subscription',
    meaning:
      'One customer on one plan for one app, with a start, an end and how it stands: Free trial, Paid, Payment late, Paused, Ended or Ended for good. Without a subscription the customer cannot use the app.',
    where:
      "The customer's page, on each app card; Customers shows them all, with chips such as Payment late",
  },
  {
    term: 'Paid every month',
    meaning:
      'Control takes no payments. When a customer pays monthly, press Payment received each time they pay. A month not paid on time shows on Home with two buttons: Payment received and Pause.',
    where: "Home, and the customer's page",
  },
  {
    term: 'Paused',
    meaning:
      'The customer can still sign in and read everything but cannot change anything. Nothing is deleted. Only you pause, never Control by itself; Payment received or Resume ends it.',
    where: "Home, and the customer's page",
  },
  {
    term: 'App server',
    meaning:
      'A running copy of an app on AWS, for example docs-nonprod. It is set up once by the Munaxa team, together with the key it uses to ask Control what each customer may use. You do not need it to add customers.',
    where: 'More, Settings',
  },
  {
    term: 'Setup file and licence',
    meaning:
      'Only for a customer who runs an app on their own server: one file (a .zip) with the signed licence, the settings and a short README for their IT team. Renew makes a new licence for the same server; download the setup file again and send it. A server that shows an activation code can also be given its licence by pasting the code.',
    where:
      "The customer's page, on the app card (Setup file, and the ⋯ menu); Customers, chip Own server",
  },
];

const STEPS: readonly string[] = [
  "Press New customer and enter the customer's name.",
  'Tick the apps they use, and for each one choose where it runs: the Munaxa cloud or their own server.',
  'Choose a plan for each app: start with the free trial or paid from today, for how long, and whether they pay every month or all at once.',
  "Enter the admin's name and email. Their cloud apps are made for them in one Munaxa organisation and the admin is emailed an invitation.",
  'Check and press Create customer. Everything is created together; if anything is wrong, nothing is created and the page says what to fix. For an app on their own server, download its setup file from the customer page.',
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
            Every button that changes something asks once first, and is kept in History.{' '}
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
