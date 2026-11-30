import type { ReactNode } from 'react';

import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Grid,
  Page,
  PageHeader,
  Table,
  TBody,
  TD,
  TR,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { PlanCommercialFields, PlanTermsFields } from '@/components/plan-terms-fields';
import { apiGet } from '@/lib/api';
import { formatDate, formatMoney, productName } from '@/lib/format';
import { describeLimit, featureName, initialTerms, limitName } from '@/lib/plan-catalogue';
import type { Plan } from '@/lib/types';

import { draftVersion, publishVersion, retireVersion } from '../../../actions';

export const metadata = { title: 'Plan' };

export default async function PlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const plan = await apiGet<
    Plan & { versions: (Plan['versions'][number] & { _count: { subscriptions: number } })[] }
  >(`/admin/plans/${id}`, `/plans/${id}`);

  // A new version starts from the newest one, so changing one limit is one edit.
  const latest = plan.versions.reduce<(typeof plan.versions)[number] | undefined>(
    (newest, v) => (newest === undefined || v.version > newest.version ? v : newest),
    undefined,
  );
  const start = initialTerms(plan.product, latest);

  return (
    <Page>
      <PageHeader
        title={plan.name}
        description={`${productName(plan.product)} · ${plan.code}${plan.description ? ` · ${plan.description}` : ''}`}
      />
      <Grid cols={{ base: 1, lg: 2 }}>
        {plan.versions.map((v) => (
          <Card key={v.id}>
            <CardHeader>
              <CardTitle>
                Version {v.version}{' '}
                <Badge tone={v.state === 'PUBLISHED' ? 'success' : 'muted'}>
                  {v.state.toLowerCase()}
                </Badge>
              </CardTitle>
              <CardDescription>
                {formatMoney(v.priceMinor, v.currency)}{' '}
                {v.billingPeriod?.toLowerCase() ?? 'bespoke term'} · trial {v.trialDays} days ·
                grace {v.graceDays} days · {v._count?.subscriptions ?? 0} subscription(s)
                {v.publishedAt ? ` · published ${formatDate(v.publishedAt)}` : ''}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {v.features.length === 0 && (
                  <span className="text-sm text-muted-foreground">No extra features</span>
                )}
                {v.features.map((f) => (
                  <Badge key={f}>{featureName(plan.product, f)}</Badge>
                ))}
              </div>
              <Table>
                <TBody>
                  {Object.entries(v.limits).map(([key, value]) => (
                    <TR key={key}>
                      <TD>{limitName(plan.product, key)}</TD>
                      <TD className="text-end">{describeLimit(plan.product, key, value)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              {v.state === 'DRAFT' && (
                <ActionForm
                  action={publishVersion}
                  submitLabel="Publish"
                  confirm="Publishing freezes these terms for ever. Publish?"
                >
                  <input type="hidden" name="versionId" value={v.id} />
                  <input type="hidden" name="planId" value={plan.id} />
                </ActionForm>
              )}
              {v.state === 'PUBLISHED' && (
                <ActionForm
                  action={retireVersion}
                  submitLabel="Retire"
                  tone="outline"
                  confirm="Retire this version? Existing subscribers keep it."
                >
                  <input type="hidden" name="versionId" value={v.id} />
                  <input type="hidden" name="planId" value={plan.id} />
                </ActionForm>
              )}
            </CardContent>
          </Card>
        ))}
      </Grid>
      <Card>
        <CardHeader>
          <CardTitle>Draft a new version</CardTitle>
          <CardDescription>
            {latest === undefined
              ? 'Tick what this version includes and set its limits.'
              : `Starts from version ${latest.version}. Change what you need; published versions never change.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={draftVersion} submitLabel="Create draft">
            <input type="hidden" name="planId" value={plan.id} />
            <input type="hidden" name="product" value={plan.product} />
            {start.dropped.length > 0 && (
              <Alert tone="warning">
                Not carried over from version {latest?.version}, because {productName(plan.product)}{' '}
                does not check them: {start.dropped.join(', ')}.
              </Alert>
            )}
            <PlanTermsFields
              product={plan.product}
              initialFeatures={start.features}
              initialLimits={start.limits}
            />
            <PlanCommercialFields />
          </ActionForm>
        </CardContent>
      </Card>
    </Page>
  );
}
