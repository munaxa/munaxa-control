import type { ReactNode } from 'react';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Page,
  PageHeader,
  Select,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { AppPicker } from '@/components/app-picker';
import { apiGet } from '@/lib/api';
import { accessToken, operatorFrom } from '@/lib/session';
import { APPS, countries, planChoices } from '@/lib/customer-setup';
import type { Deployment, Plan, TenantSighting } from '@/lib/types';

import { setUpCustomer } from '../../../actions';

export const metadata = { title: 'New customer' };

/**
 * The guided way in: who the customer is, which apps it takes, which plan for each. One button
 * makes all of it (`POST /admin/customers/setup`), or nothing if anything is refused.
 */
export default async function NewCustomerPage(): Promise<ReactNode> {
  const operator = operatorFrom((await accessToken()) ?? '');
  // Apps and plans need more than creating a customer does; without them the page is the plain
  // customer form, as before (review H1). The API refuses whatever the operator does not hold.
  const canSell =
    operator !== null &&
    ['control:catalogue:read', 'control:subscriptions:write'].every((p) =>
      operator.permissions.has(p),
    );
  const [plans, sightings, deployments] = canSell
    ? await Promise.all([
        apiGet<Plan[]>('/admin/plans', '/customers/new'),
        apiGet<TenantSighting[]>('/admin/tenant-sightings', '/customers/new'),
        apiGet<Deployment[]>('/admin/deployments?product=school', '/customers/new'),
      ])
    : [[], [], []];
  return (
    <Page width="content">
      <PageHeader
        title="New customer"
        description="Three short steps: who the customer is, which Munaxa apps they use, and which plan for each. Everything is created together when you press the button."
      />
      <ActionForm action={setUpCustomer} submitLabel="Create customer">
        <Card>
          <CardHeader>
            <CardTitle>1. About the customer</CardTitle>
            <CardDescription>The company or school you are selling to.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Field label="Customer name" htmlFor="name" required>
              <Input id="name" name="name" required maxLength={200} />
            </Field>
            <Field label="Country" htmlFor="country">
              <Select id="country" name="country" defaultValue="JO">
                <option value="">Not recorded</option>
                {countries().map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Contact email"
              htmlFor="contactEmail"
              hint="Who at the customer Munaxa talks to about the account."
            >
              <Input id="contactEmail" name="contactEmail" type="email" />
            </Field>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">More details</summary>
              <div className="mt-3">
                <Field
                  label="Legal name"
                  htmlFor="legalName"
                  hint="Only if it differs from the name above, for contracts and invoices."
                >
                  <Input id="legalName" name="legalName" maxLength={300} />
                </Field>
              </div>
            </details>
          </CardContent>
        </Card>
        {canSell && (
          <Card>
            <CardHeader>
              <CardTitle>2. Apps and plans</CardTitle>
              <CardDescription>
                Tick each app the customer uses and choose its plan. You can also add apps later
                from the customer&apos;s page.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AppPicker
                apps={APPS}
                plans={planChoices(plans)}
                sightings={sightings}
                schoolDeployments={deployments.map((d) => ({ id: d.id, name: d.name }))}
              />
            </CardContent>
          </Card>
        )}
      </ActionForm>
    </Page>
  );
}
