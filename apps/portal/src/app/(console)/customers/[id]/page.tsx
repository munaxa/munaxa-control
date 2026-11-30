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
import { AppPicker } from '@/components/app-picker';
import { StatusBadge } from '@/components/status-badge';
import { apiGet } from '@/lib/api';
import { APPS, countries, planChoices } from '@/lib/customer-setup';
import { formatDate, formatDateTime, productName } from '@/lib/format';
import type { CustomerDetail, Deployment, Onboarding, Plan, TenantSighting } from '@/lib/types';

import {
  addApps,
  createSubscription,
  linkTenant,
  registerInstallation,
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

/** What the page says after a guided step sent the operator back here. */
const DONE: Record<string, string> = {
  created: 'Customer created. Add the apps they use below.',
  'apps-added': 'Done. The apps are linked and their subscriptions have started.',
  'school-requested':
    'Done. The school is being set up: within a minute or two it appears below with its subscription, and the principal gets an invitation email.',
  'subscription-started': 'Subscription started.',
};

export const metadata = { title: 'Customer' };

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const { done } = await searchParams;
  const [customer, deployments, plans, sightings, onboardings] = await Promise.all([
    apiGet<CustomerDetail>(`/admin/customers/${id}`, `/customers/${id}`),
    apiGet<Deployment[]>('/admin/deployments'),
    apiGet<Plan[]>('/admin/plans'),
    apiGet<TenantSighting[]>('/admin/tenant-sightings'),
    apiGet<{ items: Onboarding[] }>(`/admin/onboardings?customerId=${id}&limit=50`),
  ]);
  const choices = planChoices(plans);
  // Finished ones are apps below; only what is still on its way, or failed, is shown here.
  const schoolsUnderway = onboardings.items.filter((o) => o.status !== 'DONE');
  const held = new Set(customer.tenants.map((t) => t.product));
  if (schoolsUnderway.length > 0) held.add('school');
  const addable = APPS.filter((app) => !held.has(app));
  const country =
    customer.country === null
      ? null
      : (countries().find((c) => c.code === customer.country)?.name ?? customer.country);
  const active = customer.status === 'ACTIVE';

  return (
    <Page>
      <PageHeader
        title={customer.name}
        description={
          [customer.legalName, country, customer.contactEmail].filter(Boolean).join(' · ') ||
          'No details recorded.'
        }
        actions={<Badge tone={active ? 'success' : 'muted'}>{active ? 'Active' : 'Closed'}</Badge>}
      />
      {done !== undefined && DONE[done] !== undefined && (
        <Alert tone="success" live="status">
          {DONE[done]}
        </Alert>
      )}

      <h2 className="text-lg font-semibold">Apps</h2>
      {customer.tenants.length === 0 && schoolsUnderway.length === 0 && (
        <p className="text-sm text-muted-foreground">
          This customer has no apps yet.{active && ' Add the ones they use below.'}
        </p>
      )}

      {customer.tenants.map((tenant) => {
        const live = tenant.subscriptions.find((s) => s.status !== 'CANCELLED');
        const options = choices.filter((o) => o.product === tenant.product);
        return (
          <Card key={tenant.id}>
            <CardHeader>
              <CardTitle>
                {productName(tenant.product)}: {tenant.displayName}
              </CardTitle>
              <CardDescription>
                {live === undefined ? (
                  'No subscription: the customer cannot use this app until one is started.'
                ) : (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>Plan {live.planVersion.plan.name}</span>
                    <StatusBadge status={live.status} />
                    <span>
                      {live.status === 'TRIAL' ? 'trial ends' : 'paid until'}{' '}
                      {formatDate(live.status === 'TRIAL' ? live.trialEndsAt : live.expiresAt)}
                    </span>
                    <Link
                      href={`/subscriptions/${live.id}`}
                      className="underline underline-offset-4"
                    >
                      Renew, change plan or cancel
                    </Link>
                  </span>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {live === undefined && active && options.length > 0 && (
                <ActionForm action={createSubscription} submitLabel="Start subscription">
                  <input type="hidden" name="tenantLinkId" value={tenant.id} />
                  <input type="hidden" name="customerId" value={customer.id} />
                  <Field label="Plan" htmlFor={`plan-${tenant.id}`} required>
                    <Select id={`plan-${tenant.id}`} name="planVersionId" required>
                      {options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                          {o.detail === '' ? '' : ` · ${o.detail}`}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Start with"
                    htmlFor={`start-${tenant.id}`}
                    hint="A trial is only possible when the plan offers one."
                  >
                    <Select id={`start-${tenant.id}`} name="start" defaultValue="ACTIVE">
                      <option value="ACTIVE">Paid, from today</option>
                      <option value="TRIAL">The free trial</option>
                    </Select>
                  </Field>
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted-foreground">More options</summary>
                    <div className="mt-3">
                      <Field
                        label="Paid until"
                        htmlFor={`ends-${tenant.id}`}
                        hint="Leave empty for one billing period (a month or a year, as the plan says)."
                      >
                        <Input id={`ends-${tenant.id}`} name="expiresAt" type="date" />
                      </Field>
                    </div>
                  </details>
                </ActionForm>
              )}
              {live === undefined && active && options.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  There is no {productName(tenant.product)} plan on sale yet. Add one under{' '}
                  <Link href="/plans" className="underline">
                    Plans
                  </Link>
                  .
                </p>
              )}
              {tenant.subscriptions.length > (live === undefined ? 0 : 1) && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">
                    Earlier subscriptions
                  </summary>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Plan</TH>
                        <TH>Status</TH>
                        <TH>Ended</TH>
                        <TH />
                      </TR>
                    </THead>
                    <TBody>
                      {tenant.subscriptions
                        .filter((s) => s.id !== live?.id)
                        .map((s) => (
                          <TR key={s.id}>
                            <TD>{s.planVersion.plan.name}</TD>
                            <TD>
                              <StatusBadge status={s.status} />
                            </TD>
                            <TD>{formatDate(s.cancelledAt ?? s.expiresAt ?? s.trialEndsAt)}</TD>
                            <TD>
                              <Link href={`/subscriptions/${s.id}`} className="underline">
                                Open
                              </Link>
                            </TD>
                          </TR>
                        ))}
                    </TBody>
                  </Table>
                </details>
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
              <details className="text-sm text-muted-foreground">
                <summary className="cursor-pointer">Technical details</summary>
                <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
                  <dt>Identifier in {productName(tenant.product)}</dt>
                  <dd className="font-mono break-all">{tenant.tenantRef}</dd>
                  <dt>Runs on</dt>
                  <dd>
                    {tenant.deploymentType === 'SAAS'
                      ? `Munaxa cloud, deployment ${tenant.deployment?.name ?? '—'}`
                      : "The customer's own server (licence file)"}
                  </dd>
                  {live !== undefined && (
                    <>
                      <dt>Plan terms</dt>
                      <dd>version {live.planVersion.version}</dd>
                    </>
                  )}
                </dl>
              </details>
            </CardContent>
          </Card>
        );
      })}

      {schoolsUnderway.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>School being set up</CardTitle>
            <CardDescription>
              Munaxa School is creating the school and inviting the principal. It moves up to Apps
              by itself when finished, usually within a minute or two.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <THead>
                <TR>
                  <TH>School</TH>
                  <TH>Status</TH>
                  <TH>Principal</TH>
                  <TH>Asked</TH>
                </TR>
              </THead>
              <TBody>
                {schoolsUnderway.map((o) => (
                  <TR key={o.id}>
                    <TD>
                      {o.displayName}{' '}
                      <span className="text-muted-foreground">(code {o.tenantSlug})</span>
                    </TD>
                    <TD>
                      {o.status === 'PENDING' ? (
                        <Badge tone="muted">Being set up</Badge>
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
          </CardContent>
        </Card>
      )}

      {active && addable.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Add an app</CardTitle>
            <CardDescription>
              Tick the app, say which one is theirs, and choose a plan. No identifiers to copy.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={addApps} submitLabel="Add">
              <input type="hidden" name="customerId" value={customer.id} />
              <AppPicker
                apps={addable}
                plans={choices}
                sightings={sightings}
                schoolDeployments={deployments
                  .filter((d) => d.product === 'school')
                  .map((d) => ({ id: d.id, name: d.name }))}
                organisations={customer.tenants
                  .filter((t) => t.product === 'docs' || t.product === 'work')
                  .map((t) => t.reportedLabel)
                  .filter((label): label is string => label !== null)}
              />
            </ActionForm>
          </CardContent>
        </Card>
      )}

      {active && (
        <details className="rounded-md border border-border p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            Advanced: link an app by its identifier
          </summary>
          <p className="mt-2 text-muted-foreground">
            Only for an app on the customer&apos;s own server (on premises), or when Munaxa support
            asks you to. The identifier is the app&apos;s own; copy it from the app, never invent
            one.
          </p>
          <div className="mt-3">
            <ActionForm action={linkTenant} submitLabel="Link" tone="outline">
              <input type="hidden" name="customerId" value={customer.id} />
              <Field label="App" htmlFor="product" required>
                <Select id="product" name="product" required>
                  <option value="school">Munaxa School</option>
                  <option value="work">Munaxa Work</option>
                  <option value="docs">Munaxa Docs</option>
                </Select>
              </Field>
              <Field label="Identifier" htmlFor="tenantRef" required>
                <Input
                  id="tenantRef"
                  name="tenantRef"
                  required
                  maxLength={128}
                  className="font-mono"
                />
              </Field>
              <Field label="Name to show" htmlFor="displayName" required>
                <Input id="displayName" name="displayName" required maxLength={200} />
              </Field>
              <Field label="Runs on" htmlFor="deploymentType" required>
                <Select id="deploymentType" name="deploymentType" defaultValue="ON_PREMISES">
                  <option value="ON_PREMISES">The customer&apos;s own server (licence file)</option>
                  <option value="SAAS">Munaxa cloud</option>
                </Select>
              </Field>
              <Field
                label="Deployment"
                htmlFor="deploymentId"
                hint="Munaxa cloud only: the deployment of the same app."
              >
                <Select id="deploymentId" name="deploymentId">
                  <option value="">—</option>
                  {deployments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {productName(d.product)}: {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </ActionForm>
          </div>
        </details>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{active ? 'Close customer' : 'Reopen customer'}</CardTitle>
          <CardDescription>
            Closing stops new apps and subscriptions. It changes nothing already sold and deletes
            nothing.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={setCustomerStatus}
            submitLabel={active ? 'Close customer' : 'Reopen customer'}
            tone={active ? 'destructive' : 'outline'}
            {...(active && { confirm: `Close ${customer.name}?` })}
          >
            <input type="hidden" name="customerId" value={customer.id} />
            <input type="hidden" name="version" value={customer.version} />
            <input type="hidden" name="status" value={active ? 'CLOSED' : 'ACTIVE'} />
          </ActionForm>
        </CardContent>
      </Card>
    </Page>
  );
}
