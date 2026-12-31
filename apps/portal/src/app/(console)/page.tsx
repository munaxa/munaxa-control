import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CountUp,
  Grid,
  Page,
  PageHeader,
  StatCard,
  buttonVariants,
} from '@munaxa/ui';

import { ProductMark } from '@/components/product-mark';
import { LengthChoice, QuickAction } from '@/components/quick-action';
import { PauseButton, PaymentButton } from '@/components/subscription-buttons';
import { apiGet } from '@/lib/api';
import { greeting, needsYouLine, shortApp } from '@/lib/home';
import { productName } from '@/lib/format';
import type { Dashboard, NeedsYouItem, SubscriptionSummary } from '@/lib/types';

import { extendTerm, resumeSubscription, retryOnboarding } from '../actions';

export const metadata = { title: 'Home' };

const LENGTHS = [
  { months: 1, label: '1 month' },
  { months: 6, label: '6 months' },
  { months: 12, label: '1 year' },
] as const;

/**
 * Home (owner's mockups, 17 Dec 2026): four numbers, the short list of what needs the operator
 * with one button for each, and the apps in use. Nothing here happens by itself: a late payment
 * is only shown, and pausing is always the operator's choice.
 */
export default async function HomePage(): Promise<ReactNode> {
  const [summary, needs] = await Promise.all([
    apiGet<Dashboard>('/admin/dashboard', '/'),
    apiGet<NeedsYouItem[]>('/admin/reports/needs-you', '/'),
  ]);
  // Own-server licences need the installation to renew for: read only when one is in the list.
  const ownServer = needs.some((n) => n.where === 'OWN_SERVER' && n.kind === 'TERM_ENDING')
    ? await apiGet<SubscriptionSummary[]>('/admin/subscriptions?runsOn=OWN_SERVER&limit=200', '/')
    : [];
  const now = new Date();
  const count = (statuses: string[]) =>
    statuses.reduce((n, s) => n + (summary.subscriptionsByStatus[s] ?? 0), 0);

  return (
    <Page>
      <PageHeader
        title={greeting(now)}
        description={
          needs.length === 0
            ? 'Nothing needs you right now. Everything is running.'
            : `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you. Everything else is running.`
        }
        actions={
          <Link href="/customers/new" className={buttonVariants()}>
            + New customer
          </Link>
        }
      />
      <Grid cols={{ base: 2, xl: 4 }}>
        <StatCard label="Customers" value={<CountUp value={summary.activeCustomers} />} />
        <StatCard
          label="Paying"
          value={<CountUp value={count(['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'])} />}
        />
        <StatCard label="On free trial" value={<CountUp value={count(['TRIAL'])} />} />
        <StatCard label="On their own server" value={<CountUp value={summary.ownServerApps} />} />
      </Grid>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>
              Needs you{' '}
              {needs.length > 0 && <span className="control-count ms-1">{needs.length}</span>}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {needs.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No late payments, no trials or licences ending soon, nothing paused.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {needs.map((item) => (
                  <li
                    key={`${item.kind}-${item.subscriptionId ?? item.onboardingId}`}
                    className="flex flex-wrap items-center gap-3 py-3"
                  >
                    <ProductMark product={item.product} size={40} />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/customers/${item.customer.id}`}
                        className="font-medium hover:underline"
                      >
                        {item.customer.name}
                      </Link>
                      <p className="text-sm text-muted-foreground">{needsYouLine(item, now)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <NeedsYouButtons item={item} ownServer={ownServer} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Apps in use</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ul className="divide-y divide-border">
              {(['docs', 'work', 'school'] as const).map((product) => (
                <li key={product} className="flex items-center gap-3 py-3">
                  <ProductMark product={product} size={36} />
                  <span className="flex-1 font-medium">{productName(product)}</span>
                  <span className="text-lg font-semibold">
                    {summary.tenantsByProduct[product] ?? 0}
                  </span>
                </li>
              ))}
            </ul>
            <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
              Every button asks once before it changes anything, and is kept in History.
            </p>
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}

/** The one or two buttons each kind of item needs. */
function NeedsYouButtons({
  item,
  ownServer,
}: {
  item: NeedsYouItem;
  ownServer: readonly SubscriptionSummary[];
}): ReactNode {
  const who = `${item.customer.name}, ${shortApp(item.product)}`;
  if (item.kind === 'SETUP_FAILED') {
    return item.onboardingId === null ? null : (
      <QuickAction
        action={retryOnboarding}
        label="Try again"
        title={`Try again: ${who}`}
        description="Asks the app to set up the customer again. Nothing is made twice."
        hidden={{ onboardingId: item.onboardingId, back: '/' }}
      />
    );
  }
  if (item.subscriptionId === null || item.version === null) return null;
  const subscription = { subscriptionId: item.subscriptionId, version: item.version, back: '/' };
  switch (item.kind) {
    case 'LATE_PAYMENT':
      return (
        <>
          <PaymentButton who={who} hidden={subscription} />
          <PauseButton who={who} hidden={subscription} />
        </>
      );
    case 'PAUSED':
      return (
        <>
          <PaymentButton who={who} hidden={subscription} resume />
          <QuickAction
            action={resumeSubscription}
            label="Resume"
            title={`Resume without a payment: ${who}`}
            description="Use this if it was paused by mistake. To record a payment and resume, use Payment received."
            hidden={subscription}
          />
        </>
      );
    case 'TRIAL_ENDING':
      return (
        <QuickAction
          action={extendTerm}
          label="Make it paid"
          tone="good"
          title={`Make it paid: ${who}`}
          description="The free trial ends now and the paid time starts today."
          hidden={{ ...subscription, event: 'ACTIVATE' }}
        >
          <LengthChoice legend="How long" options={LENGTHS} defaultValue={12} />
        </QuickAction>
      );
    case 'TERM_ENDING': {
      const installation =
        item.where === 'OWN_SERVER'
          ? ownServer
              .find((s) => s.id === item.subscriptionId)
              ?.tenant?.installations?.find((i) => i.status === 'ACTIVE')?.installationRef
          : undefined;
      return (
        <QuickAction
          action={extendTerm}
          label="Renew 1 year"
          variant="default"
          title={`Renew: ${who}`}
          description={
            item.where === 'OWN_SERVER'
              ? 'A new year from the end of the current licence, so renewing early loses nothing. A new licence is made for their server: download the setup file from the customer page.'
              : 'A new year from the end of the current paid time, so renewing early loses nothing.'
          }
          hidden={{
            ...subscription,
            event: 'RENEW',
            months: 12,
            ...(installation !== undefined && { installationRef: installation }),
          }}
        />
      );
    }
  }
}
