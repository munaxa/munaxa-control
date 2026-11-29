import type { ReactNode } from 'react';

import {
  Badge,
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
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { apiGet } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { Customer, Deployment, Onboarding, Plan } from '@/lib/types';

import { requestNewSchool, retryNewSchool } from '../../actions';

export const metadata = { title: 'New school' };

/** What the principal's invitation came to, in words. */
const INVITATION: Record<string, string> = {
  invited: 'Invitation emailed',
  reinvited: 'Invitation emailed again',
  exists: 'Already has a Munaxa account',
  'company-sign-in': 'Signs in with Microsoft or Google',
  disabled: 'Munaxa account is disabled',
  recently: 'Invited a few minutes ago',
  refused: 'Address refused by Munaxa sign-in',
  unavailable: 'Invitation not sent yet (email unavailable)',
};

const STATUS: Record<Onboarding['status'], ReactNode> = {
  PENDING: <Badge tone="muted">Waiting for School</Badge>,
  DONE: <Badge tone="success">Ready</Badge>,
  FAILED: <Badge tone="danger">Failed</Badge>,
};

/**
 * A new school in one action (School walkthrough H-1): the customer, the school, its own Munaxa
 * organisation, the principal's invitation and the plan. The School deployment does the rest.
 */
export default async function NewSchoolPage(): Promise<ReactNode> {
  const [onboardings, customers, deployments, plans] = await Promise.all([
    apiGet<{ items: Onboarding[] }>('/admin/onboardings?limit=50', '/schools'),
    apiGet<{ items: Customer[] }>('/admin/customers?status=ACTIVE&limit=200'),
    apiGet<Deployment[]>('/admin/deployments'),
    apiGet<Plan[]>('/admin/plans'),
  ]);
  const schoolDeployments = deployments.filter((d) => d.product === 'school');
  const schoolVersions = plans
    .filter((p) => p.product === 'school')
    .flatMap((p) =>
      p.versions.filter((v) => v.state === 'PUBLISHED').map((v) => ({ plan: p, version: v })),
    );

  return (
    <Page width="content">
      <PageHeader
        title="New school"
        description="One request. The School deployment creates the school and its principal, the school's own Munaxa organisation and the principal's invitation; then the school is linked here and its plan starts. Nothing to configure and nothing to restart."
      />
      <Card>
        <CardHeader>
          <CardTitle>Ask for a new school</CardTitle>
          <CardDescription>
            Every school gets its own Munaxa organisation. Munaxa Group&apos;s own organisation is
            never used for a customer.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {schoolDeployments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Add a School deployment and give it a credential first (Deployments).
            </p>
          ) : (
            <ActionForm action={requestNewSchool} submitLabel="Create school">
              <Field label="Customer" htmlFor="customerId" hint="Or leave this and name a new one">
                <Select id="customerId" name="customerId" defaultValue="">
                  <option value="">A new customer</option>
                  {customers.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="New customer's name" htmlFor="customerName">
                <Input id="customerName" name="customerName" maxLength={200} />
              </Field>
              <Field label="Country" htmlFor="country" hint="ISO 3166-1 alpha-2, for example JO">
                <Input id="country" name="country" maxLength={2} pattern="[A-Za-z]{2}" />
              </Field>
              <Field label="Contact email" htmlFor="contactEmail">
                <Input id="contactEmail" name="contactEmail" type="email" />
              </Field>
              <Field label="School name" htmlFor="schoolName" required>
                <Input id="schoolName" name="schoolName" required maxLength={200} />
              </Field>
              <Field
                label="School code"
                htmlFor="slug"
                required
                hint="What staff type on the sign-in page, for example al-noor"
              >
                <Input
                  id="slug"
                  name="slug"
                  required
                  maxLength={64}
                  pattern="[a-z0-9](?:[a-z0-9\-]{0,62}[a-z0-9])?"
                />
              </Field>
              <Field
                label="Munaxa organisation"
                htmlFor="organisation"
                hint="Leave empty to use the school code"
              >
                <Input
                  id="organisation"
                  name="organisation"
                  maxLength={64}
                  pattern="[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]"
                />
              </Field>
              <Field label="Principal's email" htmlFor="adminEmail" required>
                <Input id="adminEmail" name="adminEmail" type="email" required maxLength={254} />
              </Field>
              <Field label="Principal's first name" htmlFor="adminFirstName">
                <Input id="adminFirstName" name="adminFirstName" maxLength={100} />
              </Field>
              <Field label="Principal's last name" htmlFor="adminLastName">
                <Input id="adminLastName" name="adminLastName" maxLength={100} />
              </Field>
              <Field label="School deployment" htmlFor="deploymentId" required>
                <Select id="deploymentId" name="deploymentId" required>
                  {schoolDeployments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Plan" htmlFor="planVersionId" hint="Optional; can be added later">
                <Select id="planVersionId" name="planVersionId" defaultValue="">
                  <option value="">No plan yet</option>
                  {schoolVersions.map(({ plan, version }) => (
                    <option key={version.id} value={version.id}>
                      {plan.name} v{version.version}
                      {version.trialDays > 0 ? ` (${String(version.trialDays)}-day trial)` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Start as" htmlFor="start">
                <Select id="start" name="start" defaultValue="TRIAL">
                  <option value="TRIAL">Trial</option>
                  <option value="ACTIVE">Paid term</option>
                </Select>
              </Field>
            </ActionForm>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>New schools</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <THead>
              <TR>
                <TH>School</TH>
                <TH>Customer</TH>
                <TH>Organisation</TH>
                <TH>Status</TH>
                <TH>Principal</TH>
                <TH>Asked</TH>
              </TR>
            </THead>
            <TBody>
              {onboardings.items.map((o) => (
                <TR key={o.id}>
                  <TD>
                    {o.displayName} <span className="font-mono">({o.tenantSlug})</span>
                  </TD>
                  <TD>{o.customer.name}</TD>
                  <TD className="font-mono">{o.organisation}</TD>
                  <TD>
                    {STATUS[o.status]}
                    {o.status === 'FAILED' && (
                      <div className="mt-2 flex flex-col gap-2">
                        <span className="font-mono text-xs">{o.failure}</span>
                        <ActionForm action={retryNewSchool} submitLabel="Try again" tone="outline">
                          <input type="hidden" name="onboardingId" value={o.id} />
                        </ActionForm>
                      </div>
                    )}
                  </TD>
                  <TD>{o.invitation === null ? '' : (INVITATION[o.invitation] ?? o.invitation)}</TD>
                  <TD>{formatDateTime(o.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </Page>
  );
}
