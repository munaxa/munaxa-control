import type { ReactNode } from 'react';

import { Page, PageHeader } from '@munaxa/ui';

import { NewCustomerWizard } from '@/components/new-customer-wizard';
import { apiGet } from '@/lib/api';
import { countries } from '@/lib/customer-setup';
import { accessToken, operatorFrom } from '@/lib/session';
import type { Deployment, Plan } from '@/lib/types';
import { planCards } from '@/lib/wizard';

export const metadata = { title: 'New customer' };

/**
 * The apps whose cloud servers make a new customer's space when Control asks (they poll
 * `/products/<app>/onboardings`): School (since 29 Nov) and Work (`WORK_CLOUD_SETUP`, 17 Dec 2026).
 * Control can ask Docs too, but until its servers carry it out, choosing the Munaxa cloud for it
 * would wait forever: add it here when it ships.
 */
const CLOUD_SETUP_READY: readonly string[] = ['school', 'work'];

/**
 * The way in (owner's mockups, 17 Dec 2026): five short steps, and nothing is made until the last
 * one (`POST /admin/customers/setup`, one transaction). Without the permissions to sell, the page
 * says so: the API would refuse the request anyway.
 */
export default async function NewCustomerPage(): Promise<ReactNode> {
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
          title="New customer"
          description="Your account cannot add customers and sell them apps. Ask a Control administrator."
        />
      </Page>
    );
  }
  const [plans, deployments] = await Promise.all([
    apiGet<Plan[]>('/admin/plans', '/customers/new'),
    apiGet<Deployment[]>('/admin/deployments', '/customers/new'),
  ]);
  const has = (product: string) =>
    CLOUD_SETUP_READY.includes(product) && deployments.some((d) => d.product === product);
  return (
    <Page width="content">
      <PageHeader
        title="New customer"
        description="Five short steps. Nothing is created until the last one."
      />
      <NewCustomerWizard
        cards={planCards(plans)}
        cloud={{ docs: has('docs'), work: has('work'), school: has('school') }}
        countries={countries()}
      />
    </Page>
  );
}
