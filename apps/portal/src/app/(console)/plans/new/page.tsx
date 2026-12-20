import type { ReactNode } from 'react';

import { Card, CardContent, Page, PageHeader } from '@munaxa/ui';

import { PlanEditor } from '@/components/plan-editor';

export const metadata = { title: 'New plan' };

export default function NewPlanPage(): ReactNode {
  return (
    <Page width="content">
      <PageHeader
        title="New plan"
        description="Pick the app, tick what the plan includes, set its price."
      />
      <Card>
        <CardContent>
          <PlanEditor
            start={{
              features: [],
              limits: {},
              priceMinor: null,
              currency: 'JOD',
              billingPeriod: 'YEARLY',
              trialDays: 0,
              graceDays: 14,
            }}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
