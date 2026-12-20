import type { ReactNode } from 'react';

import { Card, CardContent, Page, PageHeader } from '@munaxa/ui';

import { PlanEditor } from '@/components/plan-editor';
import { apiGet } from '@/lib/api';
import { formatDate, formatMoney, productName } from '@/lib/format';
import { featureName, initialTerms } from '@/lib/plan-catalogue';
import type { Plan, PlanVersion } from '@/lib/types';

export const metadata = { title: 'Plan' };

/**
 * One plan in one form (owner pick "Build all seven", 20 Dec 2026). The form starts from the terms
 * on sale (or the newest), and "Save and sell" puts the changed terms on sale in one step. The
 * earlier terms that were sold are listed folded at the bottom, for reference only.
 */
export default async function PlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const plan = await apiGet<Plan & { versions: PlanVersion[] }>(
    `/admin/plans/${id}`,
    `/plans/${id}`,
  );
  const newestFirst = [...plan.versions].sort((a, b) => b.version - a.version);
  const current = newestFirst.find((v) => v.state === 'PUBLISHED') ?? newestFirst[0];
  const start = initialTerms(plan.product, current);
  const earlier = newestFirst.filter(
    (v) => v.id !== current?.id && v.state !== 'DRAFT' && (v._count?.subscriptions ?? 0) > 0,
  );
  const onSale = plan.versions.some((v) => v.state === 'PUBLISHED');

  return (
    <Page width="content">
      <PageHeader
        title={plan.name}
        description={`${productName(plan.product)} · ${onSale ? 'On sale' : 'Not on sale'}`}
      />
      <Card>
        <CardContent>
          <PlanEditor
            start={{
              planId: plan.id,
              product: plan.product,
              name: plan.name,
              features: start.features,
              limits: start.limits,
              priceMinor: current?.priceMinor ?? null,
              currency: current?.currency ?? 'JOD',
              billingPeriod: current?.billingPeriod ?? 'YEARLY',
              trialDays: current?.trialDays ?? 0,
              graceDays: current?.graceDays ?? 14,
              dropped: start.dropped,
            }}
          />
        </CardContent>
      </Card>
      {earlier.length > 0 && (
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer">Earlier terms ({earlier.length})</summary>
          <ul className="mt-2 flex flex-col gap-1 ps-5">
            {earlier.map((v) => (
              <li key={v.id} className="list-disc">
                {formatMoney(v.priceMinor, v.currency)}
                {v.billingPeriod === null
                  ? ''
                  : v.billingPeriod === 'MONTHLY'
                    ? ' a month'
                    : ' a year'}
                {', '}
                {v.features.length === 0
                  ? 'no extra features'
                  : v.features.map((f) => featureName(plan.product, f)).join(', ')}
                {', sold from '}
                {formatDate(v.publishedAt)} · sold {v._count?.subscriptions ?? 0} time
                {(v._count?.subscriptions ?? 0) === 1 ? '' : 's'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Page>
  );
}
