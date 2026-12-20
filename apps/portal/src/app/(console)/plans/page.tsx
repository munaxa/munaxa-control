import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Grid,
  Page,
  PageHeader,
  buttonVariants,
} from '@munaxa/ui';

import { ProductMark } from '@/components/product-mark';
import { QuickAction } from '@/components/quick-action';
import { apiGet } from '@/lib/api';
import { formatMoney, productName } from '@/lib/format';
import { featureName } from '@/lib/plan-catalogue';
import { accessToken, operatorFrom } from '@/lib/session';
import type { Plan } from '@/lib/types';

import { stopSelling } from '../../actions';

export const metadata = { title: 'Plans and prices' };

const DONE: Readonly<Record<string, string>> = {
  created: 'Done. The new plan is on sale.',
  saved: 'Saved. The new terms are on sale; customers who bought before keep theirs.',
};

/**
 * Plans and prices (owner pick "Build all seven", 20 Dec 2026): one card per plan with what it
 * includes and its price, Edit and Stop selling. Versions stay out of sight.
 */
export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string }>;
}): Promise<ReactNode> {
  const { done } = await searchParams;
  const [plans, operator] = await Promise.all([
    apiGet<Plan[]>('/admin/plans', '/plans'),
    accessToken().then((t) => operatorFrom(t ?? '')),
  ]);
  const canWrite = operator?.permissions.has('control:catalogue:write') === true;
  const byApp = ['work', 'docs', 'school']
    .map((product) => ({ product, plans: plans.filter((p) => p.product === product) }))
    .filter((group) => group.plans.length > 0);

  return (
    <Page>
      <PageHeader
        title="Plans and prices"
        description="What you sell for each app: what each plan includes and its price."
        actions={
          canWrite ? (
            <Link href="/plans/new" className={buttonVariants()}>
              New plan
            </Link>
          ) : undefined
        }
      />
      {done !== undefined && DONE[done] !== undefined && <Alert tone="success">{DONE[done]}</Alert>}
      {byApp.length === 0 && (
        <EmptyState title="No plans yet" description="Make the first one with New plan." />
      )}
      {byApp.map((group) => (
        <section key={group.product} className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ProductMark product={group.product} size={28} />
            {productName(group.product)}
          </h2>
          <Grid cols={{ base: 1, md: 2, xl: 3 }}>
            {group.plans.map((plan) => {
              const selling = [...plan.versions]
                .filter((v) => v.state === 'PUBLISHED')
                .sort((a, b) => b.version - a.version)[0];
              const shown = selling ?? [...plan.versions].sort((a, b) => b.version - a.version)[0];
              return (
                <Card key={plan.id} className={selling === undefined ? 'opacity-70' : undefined}>
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between gap-2">
                      {plan.name}
                      {selling === undefined ? (
                        <Badge tone="muted">Not on sale</Badge>
                      ) : (
                        <Badge tone="success">On sale</Badge>
                      )}
                    </CardTitle>
                    <CardDescription>
                      {shown === undefined ? (
                        'No terms yet'
                      ) : (
                        <>
                          <span className="text-lg font-semibold text-foreground">
                            {formatMoney(shown.priceMinor, shown.currency)}
                          </span>
                          {shown.billingPeriod === 'MONTHLY'
                            ? ' a month'
                            : shown.billingPeriod === 'YEARLY'
                              ? ' a year'
                              : ''}
                          {shown.trialDays > 0 && ` · ${shown.trialDays}-day free trial`}
                        </>
                      )}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    {shown !== undefined && (
                      <p className="text-sm text-muted-foreground">
                        {shown.features.length === 0
                          ? 'The basics only'
                          : shown.features.map((f) => featureName(plan.product, f)).join(' · ')}
                      </p>
                    )}
                    {canWrite && (
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/plans/${plan.id}`}
                          className={buttonVariants('outline', 'sm')}
                        >
                          {selling === undefined ? 'Edit and sell again' : 'Edit'}
                        </Link>
                        {selling !== undefined && (
                          <QuickAction
                            label="Stop selling"
                            title={`Stop selling ${plan.name}?`}
                            description="New customers can't be sold it. Customers who have it keep it, and can renew."
                            action={stopSelling}
                            confirmLabel="Stop selling"
                            tone="bad"
                            hidden={{ planId: plan.id }}
                          />
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </Grid>
        </section>
      ))}
    </Page>
  );
}
