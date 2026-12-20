import type { ReactNode } from 'react';

import { Page, PageHeader } from '@munaxa/ui';

import { NewCustomerWizard } from '@/components/new-customer-wizard';
import { apiGet } from '@/lib/api';
import { countries } from '@/lib/customer-setup';
import { accessToken, operatorFrom } from '@/lib/session';
import type { CustomerDetail, Deployment, Onboarding, Plan } from '@/lib/types';
import { type AddTo, planCards, WIZARD_APPS, type WizardApp } from '@/lib/wizard';

import { CLOUD_SETUP_READY } from '@/lib/cloud-setup';

export const metadata = { title: 'Add an app' };

/**
 * Add an app (owner pick "Build all seven", 20 Dec 2026): the same steps as New customer, without
 * the Customer step. New cloud apps join the customer's own Munaxa organisation when it has one
 * (the one Control had made for it, or the one its Docs or Work reported); the API checks it again.
 */
export default async function AddAppPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const here = `/customers/${id}/add`;
  const operator = operatorFrom((await accessToken()) ?? '');
  const canSell =
    operator !== null &&
    ['control:customers:write', 'control:catalogue:read', 'control:subscriptions:write'].every(
      (p) => operator.permissions.has(p),
    );
  if (!canSell) {
    return (
      <Page width="content">
        <PageHeader
          title="Add an app"
          description="Your account cannot sell apps. Ask a Control administrator."
        />
      </Page>
    );
  }
  const [customer, plans, deployments, onboardings] = await Promise.all([
    apiGet<CustomerDetail>(`/admin/customers/${id}`, here),
    apiGet<Plan[]>('/admin/plans', here),
    apiGet<Deployment[]>('/admin/deployments', here),
    apiGet<{ items: Onboarding[] }>(`/admin/onboardings?customerId=${id}&limit=50`, here),
  ]);
  const made = onboardings.items.find(
    (o) => o.status === 'DONE' && o.existingOrganisation === false,
  );
  const reported = customer.tenants.find(
    (t) => (t.product === 'docs' || t.product === 'work') && t.reportedLabel,
  )?.reportedLabel;
  const add: AddTo = {
    customerId: customer.id,
    customerName: customer.name,
    organisation: made?.organisation ?? reported?.toLowerCase() ?? null,
    held: WIZARD_APPS.filter((app: WizardApp) => customer.tenants.some((t) => t.product === app)),
  };
  const has = (product: string) =>
    CLOUD_SETUP_READY.includes(product) && deployments.some((d) => d.product === product);
  return (
    <Page width="content">
      <PageHeader
        title={`Add an app for ${customer.name}`}
        description="The same steps as a new customer. Nothing is created until the last one."
      />
      <NewCustomerWizard
        add={add}
        cards={planCards(plans)}
        cloud={{ docs: has('docs'), work: has('work'), school: has('school') }}
        countries={countries()}
      />
    </Page>
  );
}
