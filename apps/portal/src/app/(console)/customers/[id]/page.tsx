import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';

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
  buttonVariants,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { AppPicker } from '@/components/app-picker';
import { ProductMark } from '@/components/product-mark';
import { LengthChoice, QuickAction } from '@/components/quick-action';
import { PauseButton, PaymentButton } from '@/components/subscription-buttons';
import { apiGet } from '@/lib/api';
import { APPS, countries, planChoices } from '@/lib/customer-setup';
import { formatDate, formatDateTime, formatMoney, productName, statusTone } from '@/lib/format';
import { actorName, historySentence } from '@/lib/history';
import { longDate, shortApp } from '@/lib/home';
import { accessToken, operatorFrom } from '@/lib/session';
import type {
  AuditEvent,
  CustomerDetail,
  Deployment,
  Onboarding,
  Plan,
  TenantSighting,
} from '@/lib/types';

import {
  addApps,
  createSubscription,
  extendTerm,
  linkTenant,
  registerInstallation,
  resumeSubscription,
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
  ready: 'Customer created.',
  'ready-cloud':
    'Customer created. Their cloud apps are being made now, usually within a minute or two, and the admin gets an invitation email.',
  'ready-own-server':
    "Customer created. Download each own-server app's setup file below and send it to their IT team. Any cloud apps are being made now and the admin gets an invitation email.",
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
  const operator = operatorFrom((await accessToken()) ?? '');
  const canAudit = operator?.permissions.has('control:audit:read') === true;
  const [customer, deployments, plans, sightings, onboardings, history] = await Promise.all([
    apiGet<CustomerDetail>(`/admin/customers/${id}`, `/customers/${id}`),
    apiGet<Deployment[]>('/admin/deployments'),
    apiGet<Plan[]>('/admin/plans'),
    apiGet<TenantSighting[]>('/admin/tenant-sightings'),
    apiGet<{ items: Onboarding[] }>(`/admin/onboardings?customerId=${id}&limit=50`),
    canAudit
      ? apiGet<AuditEvent[]>(`/admin/audit?customerId=${id}&limit=12`)
      : Promise.resolve([] as AuditEvent[]),
  ]);
  const choices = planChoices(plans);
  // Finished ones are apps below; only what is still on its way, or failed, is shown here.
  const schoolsUnderway = onboardings.items.filter((o) => o.status !== 'DONE');
  const held = new Set(customer.tenants.map((t) => t.product));
  for (const o of schoolsUnderway) held.add(o.product);
  const addable = APPS.filter((app) => !held.has(app));
  const country =
    customer.country === null
      ? null
      : (countries().find((c) => c.code === customer.country)?.name ?? customer.country);
  const active = customer.status === 'ACTIVE';
  const organisation = onboardings.items.find((o) => o.status === 'DONE')?.organisation;
  const now = new Date();
  const back = `/customers/${customer.id}`;

  return (
    <Page>
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <Link href="/customers" className="hover:underline">
          Customers
        </Link>{' '}
        ›
      </nav>
      <PageHeader
        title={customer.name}
        description={
          [customer.legalName, country, customer.contactEmail].filter(Boolean).join(' · ') ||
          'No details recorded.'
        }
        actions={
          <div className="flex items-center gap-2">
            {!active && <Badge tone="muted">Closed</Badge>}
            {active && addable.length > 0 && (
              <a href="#add-app" className={buttonVariants()}>
                + Add an app
              </a>
            )}
          </div>
        }
      />
      {done !== undefined && DONE[done] !== undefined && (
        <Alert tone="success" live="status">
          {DONE[done]}
        </Alert>
      )}

      {customer.tenants.length === 0 && schoolsUnderway.length === 0 && (
        <p className="text-sm text-muted-foreground">
          This customer has no apps yet.{active && ' Add the ones they use below.'}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        {customer.tenants.map((tenant) => (
          <AppCard
            key={tenant.id}
            tenant={tenant}
            customer={customer}
            choices={choices}
            organisation={organisation}
            now={now}
            back={back}
          />
        ))}
      </div>

      {schoolsUnderway.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Being set up</CardTitle>
            <CardDescription>
              Munaxa is making these apps in the cloud and emailing the admin an invitation. Each
              moves up by itself when finished, usually within a minute or two.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <THead>
                <TR>
                  <TH>App</TH>
                  <TH>Status</TH>
                  <TH>Admin</TH>
                  <TH>Asked</TH>
                </TR>
              </THead>
              <TBody>
                {schoolsUnderway.map((o) => (
                  <TR key={o.id}>
                    <TD>
                      <span className="inline-flex items-center gap-2">
                        <ProductMark product={o.product} size={28} />
                        {productName(o.product)}: {o.displayName}
                        {o.product === 'school' && (
                          <span className="text-muted-foreground">(code {o.tenantSlug})</span>
                        )}
                      </span>
                    </TD>
                    <TD>
                      {o.status === 'PENDING' ? (
                        <Badge tone="muted">
                          {o.afterOnboardingId === null
                            ? 'Being set up'
                            : 'Waiting for the first app'}
                        </Badge>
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

      {canAudit && history.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TBody>
                {history.map((e) => (
                  <TR key={e.id}>
                    <TD className="w-44 whitespace-nowrap text-muted-foreground">
                      {formatDateTime(e.at)}
                    </TD>
                    <TD>
                      <span className="text-muted-foreground">
                        {actorName(e, operator?.subject)}:
                      </span>{' '}
                      {historySentence(e)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Link
              href={`/audit?customerId=${customer.id}`}
              className="mt-3 inline-block text-sm text-muted-foreground underline underline-offset-4"
            >
              All history
            </Link>
          </CardContent>
        </Card>
      )}

      {active && addable.length > 0 && (
        <Card id="add-app">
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

      <details className="rounded-2xl border border-border p-4 text-sm">
        <summary className="cursor-pointer font-medium">
          More: link an app by its identifier, close the customer
        </summary>
        <div className="mt-4 flex flex-col gap-6">
          {active && (
            <details className="rounded-md border border-border p-4 text-sm">
              <summary className="cursor-pointer font-medium">
                Advanced: link an app by its identifier
              </summary>
              <p className="mt-2 text-muted-foreground">
                Only for an app on the customer&apos;s own server (on premises), or when Munaxa
                support asks you to. The identifier is the app&apos;s own; copy it from the app,
                never invent one.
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
                      <option value="ON_PREMISES">
                        The customer&apos;s own server (licence file)
                      </option>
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
                Closing stops new apps and subscriptions. It changes nothing already sold and
                deletes nothing.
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
        </div>
      </details>
    </Page>
  );
}

type TenantDetail = CustomerDetail['tenants'][number];

const PER: Readonly<Record<string, string>> = { MONTHLY: '/month', YEARLY: '/year' };

const LENGTHS = [
  { months: 1, label: '1 month' },
  { months: 6, label: '6 months' },
  { months: 12, label: '1 year' },
] as const;

/**
 * One app of the customer (owner's mockups, 17 Dec 2026): the Munaxa symbol in the app's colour,
 * where it runs, its plan and paid time, and the buttons for what usually comes next. Everything
 * else (identifiers, installations, earlier subscriptions) is folded away under Technical details.
 */
function AppCard({
  tenant,
  customer,
  choices,
  organisation,
  now,
  back,
}: {
  tenant: TenantDetail;
  customer: CustomerDetail;
  choices: ReturnType<typeof planChoices>;
  organisation: string | undefined;
  now: Date;
  back: string;
}): ReactNode {
  const live = tenant.subscriptions.find((s) => s.status !== 'CANCELLED');
  const options = choices.filter((o) => o.product === tenant.product);
  const own = tenant.deploymentType === 'ON_PREMISES';
  const active = customer.status === 'ACTIVE';
  const server = tenant.installations.find((i) => i.status === 'ACTIVE');
  const who = `${customer.name}, ${shortApp(tenant.product)}`;
  const monthly = live?.paymentSchedule === 'MONTHLY';
  const paidUntil = live?.paidUntil ?? null;
  const daysLate =
    monthly && paidUntil !== null && new Date(paidUntil) < now
      ? Math.floor((now.getTime() - new Date(paidUntil).getTime()) / 86_400_000)
      : null;
  const paused = live?.status === 'SUSPENDED';
  const hidden =
    live === undefined ? null : { subscriptionId: live.id, version: live.version, back };
  const pill =
    live === undefined
      ? { tone: 'muted' as const, text: 'No subscription' }
      : paused
        ? { tone: 'danger' as const, text: 'Paused' }
        : daysLate !== null
          ? { tone: 'warning' as const, text: 'Payment late' }
          : live.status === 'TRIAL'
            ? { tone: 'default' as const, text: 'Free trial' }
            : live.status === 'ACTIVE'
              ? { tone: 'success' as const, text: monthly ? 'Paid monthly' : 'Paid' }
              : { tone: statusTone(live.status), text: live.status };
  const v = live?.planVersion;

  return (
    <Card className={paused ? 'border-red-300' : undefined}>
      <CardHeader>
        <div className="flex items-start gap-3">
          <ProductMark product={tenant.product} size={48} />
          <div className="min-w-0 flex-1">
            <CardTitle>{productName(tenant.product)}</CardTitle>
            <CardDescription>
              {own
                ? `Their own server${server === undefined ? '' : ` · server …${server.installationRef.slice(-6)}`}`
                : `Munaxa cloud${tenant.reportedLabel !== null ? ` · organisation ${tenant.reportedLabel}` : organisation !== undefined ? ` · organisation ${organisation}` : ''}`}
            </CardDescription>
          </div>
          <Badge tone={pill.tone}>{pill.text}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {paused && (
          <Alert tone="danger">
            Paused: their people can sign in and read everything but cannot change anything. Nothing
            is deleted.
          </Alert>
        )}
        {live !== undefined && v !== undefined && (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Plan</dt>
            <dd>
              {v.plan.name}
              {v.priceMinor !== null && v.currency !== null && (
                <span className="text-muted-foreground">
                  {' '}
                  · {formatMoney(v.priceMinor, v.currency)}
                  {v.billingPeriod === null ? '' : PER[v.billingPeriod]}
                </span>
              )}
            </dd>
            {live.status === 'TRIAL' && (
              <>
                <dt className="text-muted-foreground">Trial ends</dt>
                <dd>{longDate(live.trialEndsAt)}</dd>
              </>
            )}
            {monthly && live.status !== 'TRIAL' && (
              <>
                <dt className="text-muted-foreground">Paid until</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  {longDate(paidUntil)}
                  {daysLate !== null && (
                    <Badge tone="danger">
                      Unpaid · {daysLate} day{daysLate === 1 ? '' : 's'} late
                    </Badge>
                  )}
                </dd>
              </>
            )}
            {live.status !== 'TRIAL' && (
              <>
                <dt className="text-muted-foreground">{own ? 'Licence ends' : 'Contract ends'}</dt>
                <dd>{longDate(live.expiresAt)}</dd>
              </>
            )}
          </dl>
        )}

        {hidden !== null && live !== undefined && active && (
          <div className="flex flex-wrap gap-2">
            {own && server !== undefined && (
              <a href={`/setup-files/${live.id}`} className={buttonVariants('default', 'sm')}>
                ⬇ Setup file
              </a>
            )}
            {monthly && live.status !== 'TRIAL' && !paused && (
              <PaymentButton who={who} hidden={hidden} />
            )}
            {paused && (
              <>
                {monthly && <PaymentButton who={who} hidden={hidden} resume />}
                <QuickAction
                  action={resumeSubscription}
                  label="Resume"
                  title={`Resume without a payment: ${who}`}
                  description="Use this if it was paused by mistake."
                  hidden={hidden}
                />
              </>
            )}
            {live.status === 'TRIAL' && (
              <QuickAction
                action={extendTerm}
                label="Make it paid"
                tone="good"
                title={`Make it paid: ${who}`}
                description="The free trial ends now and the paid time starts today."
                hidden={{ ...hidden, event: 'ACTIVATE' }}
              >
                <LengthChoice legend="How long" options={LENGTHS} defaultValue={12} />
              </QuickAction>
            )}
            {['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED'].includes(live.status) && (
              <QuickAction
                action={extendTerm}
                label="Renew 1 year"
                title={`Renew: ${who}`}
                description={
                  own
                    ? 'A new year from the end of the current licence, so renewing early loses nothing. A new licence is made for their server; then download the setup file again.'
                    : 'A new year from the end of the current contract, so renewing early loses nothing.'
                }
                hidden={{
                  ...hidden,
                  event: 'RENEW',
                  months: 12,
                  ...(own && server !== undefined && { installationRef: server.installationRef }),
                }}
              />
            )}
            <Link href={`/subscriptions/${live.id}`} className={buttonVariants('outline', 'sm')}>
              Change plan
            </Link>
            {!paused && ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'TRIAL'].includes(live.status) && (
              <PauseButton who={who} hidden={hidden} />
            )}
          </div>
        )}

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
          </ActionForm>
        )}
        {live === undefined && active && options.length === 0 && (
          <p className="text-sm text-muted-foreground">
            There is no {productName(tenant.product)} plan on sale yet. Add one under{' '}
            <Link href="/plans" className="underline">
              Plans and prices
            </Link>
            .
          </p>
        )}

        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer">Technical details</summary>
          <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt>Identifier in {productName(tenant.product)}</dt>
            <dd className="font-mono break-all">{tenant.tenantRef}</dd>
            <dt>Runs on</dt>
            <dd>
              {own
                ? "The customer's own server (licence file)"
                : `Munaxa cloud, server ${tenant.deployment?.name ?? '—'}`}
            </dd>
            {live !== undefined && (
              <>
                <dt>Plan terms</dt>
                <dd>version {live.planVersion.version}</dd>
              </>
            )}
            {tenant.installations.map((i) => (
              <Fragment key={i.id}>
                <dt>Server ({i.status === 'ACTIVE' ? 'in use' : 'replaced'})</dt>
                <dd className="font-mono break-all">
                  {i.installationRef}, registered {formatDateTime(i.registeredAt)}
                </dd>
              </Fragment>
            ))}
          </dl>
          {tenant.subscriptions.length > (live === undefined ? 0 : 1) && (
            <ul className="mt-2 list-disc ps-5">
              {tenant.subscriptions
                .filter((s) => s.id !== live?.id)
                .map((s) => (
                  <li key={s.id}>
                    Earlier: {s.planVersion.plan.name}, {s.status.toLowerCase()},{' '}
                    {formatDate(s.cancelledAt ?? s.expiresAt ?? s.trialEndsAt)}{' '}
                    <Link href={`/subscriptions/${s.id}`} className="underline">
                      Open
                    </Link>
                  </li>
                ))}
            </ul>
          )}
          {own && active && (
            <div className="mt-3">
              <ActionForm
                action={registerInstallation}
                submitLabel="Register a new server"
                tone="outline"
              >
                <input type="hidden" name="tenantLinkId" value={tenant.id} />
                <input type="hidden" name="customerId" value={customer.id} />
                <Field
                  label="New server's identifier"
                  htmlFor={`inst-${tenant.id}`}
                  hint="Only when they move to another server: the LICENSE_INSTALLATION_ID set on it."
                  required
                >
                  <Input id={`inst-${tenant.id}`} name="installationRef" required maxLength={128} />
                </Field>
              </ActionForm>
            </div>
          )}
        </details>
      </CardContent>
    </Card>
  );
}
