import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Page,
  PageHeader,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { NewPlanFields } from '@/components/plan-terms-fields';
import { apiGet } from '@/lib/api';
import { productName } from '@/lib/format';
import type { Plan } from '@/lib/types';

import { createPlan } from '../../actions';

export const metadata = { title: 'Plans and prices' };

export default async function PlansPage(): Promise<ReactNode> {
  const plans = await apiGet<Plan[]>('/admin/plans', '/plans');
  return (
    <Page>
      <PageHeader
        title="Plans and prices"
        description="The packages you sell for each app: what is included and the price. When you change a plan's terms you create a new version, so customers who already bought it keep what they bought."
      />
      <Card>
        <CardContent>
          <Table>
            <THead>
              <TR>
                <TH>Plan</TH>
                <TH>Product</TH>
                <TH>Code</TH>
                <TH>Versions</TH>
              </TR>
            </THead>
            <TBody>
              {plans.map((p) => (
                <TR key={p.id}>
                  <TD>
                    <Link
                      href={`/plans/${p.id}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {p.name}
                    </Link>
                  </TD>
                  <TD>{productName(p.product)}</TD>
                  <TD className="font-mono">{p.code}</TD>
                  <TD className="flex gap-1">
                    {p.versions.map((v) => (
                      <Badge key={v.id} tone={v.state === 'PUBLISHED' ? 'success' : 'muted'}>
                        v{v.version} {v.state.toLowerCase()}
                      </Badge>
                    ))}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>New plan</CardTitle>
          <CardDescription>
            Pick the product, then tick what the plan includes. This creates the plan and its first
            draft version; publish the draft on the plan&apos;s page to sell it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={createPlan} submitLabel="Create plan">
            <NewPlanFields />
          </ActionForm>
        </CardContent>
      </Card>
    </Page>
  );
}
