import Link from 'next/link';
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
import { StatusBadge } from '@/components/status-badge';
import { apiGet } from '@/lib/api';
import { formatDate, formatDateTime, productName } from '@/lib/format';
import type { CustomerDetail, Deployment, Onboarding, Plan, TenantSighting } from '@/lib/types';

import {
  createSubscription,
  linkTenant,
  registerInstallation,
  requestNewSchool,
  retryNewSchool,
  setCustomerStatus,
} from '../../../actions';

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

export const metadata = { title: 'Customer' };

export default async function CustomerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const [customer, deployments, plans, sightings, onboardings] = await Promise.all([
    apiGet<CustomerDetail>(`/admin/customers/${id}`, `/customers/${id}`),
    apiGet<Deployment[]>('/admin/deployments'),
    apiGet<Plan[]>('/admin/plans'),
    apiGet<TenantSighting[]>('/admin/tenant-sightings'),
    apiGet<{ items: Onboarding[] }>(`/admin/onboardings?customerId=${id}&limit=50`),
  ]);
  const schoolDeployments = deployments.filter((d) => d.product === 'school');
  // Finished ones are tenants above; only what is still on its way, or failed, is shown here.
  const schoolsUnderway = onboardings.items.filter((o) => o.status !== 'DONE');
  const sellable = plans.flatMap((p) =>
    p.versions
      .filter((v) => v.state === 'PUBLISHED')
      .map((v) => ({ product: p.product, id: v.id, label: `${p.name} v${v.version}` })),
  );

  return (
    <Page>
      <PageHeader
        title={customer.name}
        description={
          [customer.legalName, customer.country, customer.contactEmail]
            .filter(Boolean)
            .join(' · ') || 'No details recorded.'
        }
        actions={
          <Badge tone={customer.status === 'ACTIVE' ? 'success' : 'muted'}>
            {customer.status === 'ACTIVE' ? 'Active' : 'Closed'}
          </Badge>
        }
      />

      {customer.tenants.map((tenant) => {
        const live = tenant.subscriptions.find((s) => s.status !== 'CANCELLED');
        const options = sellable.filter((o) => o.product === tenant.product);
        return (
          <Card key={tenant.id}>
            <CardHeader>
              <CardTitle>
                {productName(tenant.product)} — {tenant.displayName}
              </CardTitle>
              <CardDescription>
                Tenant <code className="font-mono">{tenant.tenantRef}</code> ·{' '}
                {tenant.deploymentType === 'SAAS'
                  ? `SaaS on ${tenant.deployment?.name ?? 'a deployment'}`
                  : 'On premises (licence file)'}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {tenant.subscriptions.length > 0 && (
                <Table>
                  <THead>
                    <TR>
                      <TH>Subscription</TH>
                      <TH>Plan</TH>
                      <TH>Status</TH>
                      <TH>Ends</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {tenant.subscriptions.map((s) => (
                      <TR key={s.id}>
                        <TD>
                          <Link
                            href={`/subscriptions/${s.id}`}
                            className="font-mono underline-offset-4 hover:underline"
                          >
                            {s.id.slice(0, 8)}
                          </Link>
                        </TD>
                        <TD>
                          {s.planVersion.plan.name} v{s.planVersion.version}
                        </TD>
                        <TD>
                          <StatusBadge status={s.status} />
                        </TD>
                        <TD>{formatDate(s.expiresAt ?? s.trialEndsAt)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
              {live === undefined && customer.status === 'ACTIVE' && (
                <ActionForm action={createSubscription} submitLabel="Start subscription">
                  <input type="hidden" name="tenantLinkId" value={tenant.id} />
                  <Field label="Plan version" htmlFor={`plan-${tenant.id}`} required>
                    <Select id={`plan-${tenant.id}`} name="planVersionId" required>
                      {options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Start as" htmlFor={`start-${tenant.id}`}>
                    <Select id={`start-${tenant.id}`} name="start" defaultValue="ACTIVE">
                      <option value="ACTIVE">Paid term</option>
                      <option value="TRIAL">Trial</option>
                    </Select>
                  </Field>
                  <Field
                    label="Term ends"
                    htmlFor={`ends-${tenant.id}`}
                    hint="Leave empty for one billing period."
                  >
                    <Input id={`ends-${tenant.id}`} name="expiresAt" type="date" />
                  </Field>
                </ActionForm>
              )}
              {tenant.deploymentType === 'ON_PREMISES' && (
                <>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Installation</TH>
                        <TH>Status</TH>
                        <TH>Registered</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {tenant.installations.map((i) => (
                        <TR key={i.id}>
                          <TD className="font-mono">{i.installationRef}</TD>
                          <TD>
                            <Badge tone={i.status === 'ACTIVE' ? 'success' : 'muted'}>
                              {i.status === 'ACTIVE' ? 'Active' : 'Replaced'}
                            </Badge>
                          </TD>
                          <TD>{formatDateTime(i.registeredAt)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                  <ActionForm
                    action={registerInstallation}
                    submitLabel="Register installation"
                    tone="outline"
                  >
                    <input type="hidden" name="tenantLinkId" value={tenant.id} />
                    <input type="hidden" name="customerId" value={customer.id} />
                    <Field
                      label="Installation identifier"
                      htmlFor={`inst-${tenant.id}`}
                      hint="The LICENSE_INSTALLATION_ID configured on the customer's server."
                      required
                    >
                      <Input
                        id={`inst-${tenant.id}`}
                        name="installationRef"
                        required
                        maxLength={128}
                      />
                    </Field>
                  </ActionForm>
                </>
              )}
            </CardContent>
          </Card>
        );
      })}

      {customer.status === 'ACTIVE' && (
        <Card>
          <CardHeader>
            <CardTitle>Add a Munaxa School tenant</CardTitle>
            <CardDescription>
              The School deployment creates the school, its principal, the school&apos;s Munaxa
              organisation and the principal&apos;s invitation; within a minute the school appears
              above as this customer&apos;s tenant, and its subscription is added there, as for Docs
              and Work.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {schoolsUnderway.length > 0 && (
              <Table>
                <THead>
                  <TR>
                    <TH>School</TH>
                    <TH>Organisation</TH>
                    <TH>Status</TH>
                    <TH>Principal</TH>
                    <TH>Asked</TH>
                  </TR>
                </THead>
                <TBody>
                  {schoolsUnderway.map((o) => (
                    <TR key={o.id}>
                      <TD>
                        {o.displayName} <span className="font-mono">({o.tenantSlug})</span>
                      </TD>
                      <TD className="font-mono">{o.organisation}</TD>
                      <TD>
                        {o.status === 'PENDING' ? (
                          <Badge tone="muted">Waiting for School</Badge>
                        ) : (
                          <div className="flex flex-col gap-2">
                            <Badge tone="danger">Failed</Badge>
                            <span className="font-mono text-xs">{o.failure}</span>
                            <ActionForm
                              action={retryNewSchool}
                              submitLabel="Try again"
                              tone="outline"
                            >
                              <input type="hidden" name="onboardingId" value={o.id} />
                              <input type="hidden" name="customerId" value={customer.id} />
                            </ActionForm>
                          </div>
                        )}
                      </TD>
                      <TD>
                        {o.invitation === null ? '' : (INVITATION[o.invitation] ?? o.invitation)}
                      </TD>
                      <TD>{formatDateTime(o.createdAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            {schoolDeployments.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Add a School deployment and give it a credential first (Deployments).
              </p>
            ) : (
              <ActionForm action={requestNewSchool} submitLabel="Create school">
                <input type="hidden" name="customerId" value={customer.id} />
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
                <label className="inline-flex cursor-pointer items-start gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    name="existingOrganisation"
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  />
                  <span>
                    This customer already has this Munaxa organisation (it uses Docs or Work): add
                    the school to it, so its people keep one account and one organisation
                  </span>
                </label>
                <Field label="Principal's email" htmlFor="adminEmail" required>
                  <Input id="adminEmail" name="adminEmail" type="email" required maxLength={254} />
                </Field>
                <Field label="Principal's first name" htmlFor="adminFirstName">
                  <Input id="adminFirstName" name="adminFirstName" maxLength={100} />
                </Field>
                <Field label="Principal's last name" htmlFor="adminLastName">
                  <Input id="adminLastName" name="adminLastName" maxLength={100} />
                </Field>
                <Field label="School deployment" htmlFor="schoolDeploymentId" required>
                  <Select id="schoolDeploymentId" name="deploymentId" required>
                    {schoolDeployments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </ActionForm>
            )}
          </CardContent>
        </Card>
      )}

      {customer.status === 'ACTIVE' && (
        <Card>
          <CardHeader>
            <CardTitle>Link a product tenant</CardTitle>
            <CardDescription>
              {sightings.length > 0
                ? 'Pick the organisation from the list: these are the tenants your product deployments have reported that no customer holds yet. The identifier is filled in for you.'
                : 'No unlinked tenants have been reported yet. A SaaS organisation appears here automatically once its product first checks its licence.'}
            </CardDescription>
          </CardHeader>
          {sightings.length > 0 && (
            <CardContent>
              <ActionForm action={linkTenant} submitLabel="Link selected tenant">
                <input type="hidden" name="customerId" value={customer.id} />
                <Field label="Reported tenant" htmlFor="sightingId" required>
                  <Select id="sightingId" name="sightingId" required>
                    {sightings.map((s) => (
                      <option key={s.id} value={s.id}>
                        {productName(s.product)} — {s.label ?? 'unnamed'} · {s.tenantRef} ·{' '}
                        {s.deployment.name} · last seen {formatDateTime(s.lastSeenAt)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Display name"
                  htmlFor="sightedDisplayName"
                  hint="Optional. Leave empty to use the name the product reported."
                >
                  <Input id="sightedDisplayName" name="displayName" maxLength={200} />
                </Field>
              </ActionForm>
            </CardContent>
          )}
        </Card>
      )}

      {customer.status === 'ACTIVE' && (
        <Card>
          <CardHeader>
            <CardTitle>Link a tenant by its identifier</CardTitle>
            <CardDescription>
              For an on-premises installation, or a tenant that has not been reported yet. The
              identifier is the product&apos;s own; copy it from the product, never invent one.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={linkTenant} submitLabel="Link tenant">
              <input type="hidden" name="customerId" value={customer.id} />
              <Field label="Product" htmlFor="product" required>
                <Select id="product" name="product" required>
                  <option value="school">Munaxa School</option>
                  <option value="work">Munaxa Work</option>
                  <option value="docs">Munaxa Docs</option>
                </Select>
              </Field>
              <Field label="Tenant identifier" htmlFor="tenantRef" required>
                <Input
                  id="tenantRef"
                  name="tenantRef"
                  required
                  maxLength={128}
                  className="font-mono"
                />
              </Field>
              <Field label="Display name" htmlFor="displayName" required>
                <Input id="displayName" name="displayName" required maxLength={200} />
              </Field>
              <Field label="Delivery" htmlFor="deploymentType" required>
                <Select id="deploymentType" name="deploymentType" defaultValue="SAAS">
                  <option value="SAAS">SaaS (served by a deployment)</option>
                  <option value="ON_PREMISES">On premises (licence file)</option>
                </Select>
              </Field>
              <Field
                label="Deployment"
                htmlFor="deploymentId"
                hint="SaaS only. Must be the same product."
              >
                <Select id="deploymentId" name="deploymentId">
                  <option value="">—</option>
                  {deployments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {productName(d.product)} — {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            {customer.status === 'ACTIVE' ? 'Close customer' : 'Reopen customer'}
          </CardTitle>
          <CardDescription>
            Closing stops new tenants and subscriptions. It changes nothing already sold and deletes
            nothing.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={setCustomerStatus}
            submitLabel={customer.status === 'ACTIVE' ? 'Close customer' : 'Reopen customer'}
            tone={customer.status === 'ACTIVE' ? 'destructive' : 'outline'}
            {...(customer.status === 'ACTIVE' && { confirm: `Close ${customer.name}?` })}
          >
            <input type="hidden" name="customerId" value={customer.id} />
            <input type="hidden" name="version" value={customer.version} />
            <input
              type="hidden"
              name="status"
              value={customer.status === 'ACTIVE' ? 'CLOSED' : 'ACTIVE'}
            />
          </ActionForm>
        </CardContent>
      </Card>
    </Page>
  );
}
