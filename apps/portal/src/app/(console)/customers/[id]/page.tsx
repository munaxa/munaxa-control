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
  Textarea,
  TR,
  buttonVariants,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { MoreMenu, type MenuEntry } from '@/components/menu-dialogs';
import { ProductMark } from '@/components/product-mark';
import { LengthChoice, QuickAction } from '@/components/quick-action';
import { PauseButton, PaymentButton } from '@/components/subscription-buttons';
import { apiGet } from '@/lib/api';
import { APPS, countries, planChoices } from '@/lib/customer-setup';
import { formatDateTime, formatMoney, productName, statusWord } from '@/lib/format';
import { actorName, historySentence } from '@/lib/history';
import { longDate, shortApp } from '@/lib/home';
import { accessToken, operatorFrom } from '@/lib/session';
import type {
  AuditEvent,
  CustomerDetail,
  DataDeletion,
  Deployment,
  Onboarding,
  Plan,
  SubscriptionDetail,
} from '@/lib/types';
import { changeCards, type PlanCard } from '@/lib/wizard';

import {
  activateCode,
  changePlanTo,
  createSubscription,
  deleteDataNow,
  markDeletionTold,
  editCustomer,
  endApp,
  extendTerm,
  holdDeletion,
  linkTenant,
  moveServer,
  releaseDeletion,
  undoDeleteDataNow,
  resumeSubscription,
  retryNewSchool,
  setCustomerStatus,
  setPaymentSchedule,
  withdrawLicence,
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
  created: 'Customer created. Add the apps they use with Add an app.',
  'apps-added': 'Done. The apps are added and their subscriptions have started.',
  'school-requested':
    'Done. The school is being set up: within a minute or two it appears below with its subscription, and the principal gets an invitation email.',
  'added-cloud':
    'Done. The new app is being made in the Munaxa cloud, usually within a minute or two, and the admin gets an invitation email.',
  'subscription-started': 'Subscription started.',
  ready: 'Customer created.',
  'ready-cloud':
    'Customer created. Their cloud apps are being made now, usually within a minute or two, and the admin gets an invitation email.',
  'ready-own-server':
    "Done. Download each own-server app's setup file below and send it to their IT team. Any cloud apps are being made now and the admin gets an invitation email.",
};

export const metadata = { title: 'Customer' };

/**
 * One customer (owner, 20 Dec 2026): its apps as cards with the everyday buttons, the rarer ones in
 * each card's ⋯ menu, anything still being made, and its history. The customer's own rare actions
 * (edit, link by identifier, close) are in one More menu at the top. Every change happens here.
 */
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
  const can = (permission: string) => operator?.permissions.has(permission) === true;
  const canAudit = can('control:audit:read');
  const [customer, deployments, plans, onboardings, deletions, history] = await Promise.all([
    apiGet<CustomerDetail>(`/admin/customers/${id}`, `/customers/${id}`),
    apiGet<Deployment[]>('/admin/deployments'),
    apiGet<Plan[]>('/admin/plans'),
    apiGet<{ items: Onboarding[] }>(`/admin/onboardings?customerId=${id}&limit=50`),
    apiGet<{ items: DataDeletion[] }>(`/admin/deletions?customerId=${id}&limit=50`),
    canAudit
      ? apiGet<AuditEvent[]>(`/admin/audit?customerId=${id}&limit=12`)
      : Promise.resolve([] as AuditEvent[]),
  ]);
  // Licences live on the subscription: read only for apps on the customer's own server.
  const ownServerLive = customer.tenants.flatMap((t) => {
    const live = t.subscriptions.find((s) => s.status !== 'CANCELLED');
    return t.deploymentType === 'ON_PREMISES' && live !== undefined ? [live.id] : [];
  });
  const details = await Promise.all(
    ownServerLive.map((sid) => apiGet<SubscriptionDetail>(`/admin/subscriptions/${sid}`)),
  );
  const choices = planChoices(plans);
  // Finished ones are apps below; only what is still on its way, or failed, is shown here.
  const underway = onboardings.items.filter((o) => o.status !== 'DONE');
  const held = new Set(customer.tenants.map((t) => t.product));
  for (const o of underway) held.add(o.product);
  const addable = APPS.filter((app) => !held.has(app));
  const country =
    customer.country === null
      ? null
      : (countries().find((c) => c.code === customer.country)?.name ?? customer.country);
  const active = customer.status === 'ACTIVE';
  const organisation = onboardings.items.find((o) => o.status === 'DONE')?.organisation;
  const now = new Date();
  const back = `/customers/${customer.id}`;

  const customerMenu: MenuEntry[] = [
    ...(can('control:customers:write')
      ? [
          {
            id: 'edit',
            label: 'Edit details',
            hint: 'Name, country, contact email',
            dialog: {
              title: `Edit details: ${customer.name}`,
              description: 'How the customer is named in Control and who Munaxa talks to.',
              action: editCustomer,
              confirmLabel: 'Save',
              hidden: { customerId: customer.id, version: customer.version },
              body: <CustomerFields customer={customer} />,
            },
          } satisfies MenuEntry,
        ]
      : []),
    ...(canAudit
      ? [{ id: 'history', label: 'All history', href: `/audit?customerId=${customer.id}` }]
      : []),
    ...(active && can('control:customers:write')
      ? [
          {
            id: 'link',
            label: 'Link an app by its identifier',
            hint: 'Only when Munaxa support asks you to',
            dialog: {
              title: 'Link an app by its identifier',
              description:
                "Only for an app that already exists, when Munaxa support asks you to. The identifier is the app's own: copy it from the app, never invent one.",
              action: linkTenant,
              confirmLabel: 'Link',
              hidden: { customerId: customer.id },
              body: <LinkFields deployments={deployments} />,
            },
          } satisfies MenuEntry,
        ]
      : []),
    ...(can('control:customers:write')
      ? [
          {
            id: 'close',
            label: active ? 'Close customer' : 'Reopen customer',
            hint: active
              ? 'No new apps. Changes nothing sold, deletes nothing.'
              : 'Apps can be added again.',
            destructive: active,
            dialog: {
              title: `${active ? 'Close' : 'Reopen'} ${customer.name}?`,
              description: active
                ? 'Closing stops new apps and subscriptions. It changes nothing already sold and deletes nothing.'
                : 'Reopening lets you add apps again.',
              action: setCustomerStatus,
              confirmLabel: active ? 'Close customer' : 'Reopen customer',
              hidden: {
                customerId: customer.id,
                version: customer.version,
                status: active ? 'CLOSED' : 'ACTIVE',
              },
            },
          } satisfies MenuEntry,
        ]
      : []),
  ];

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
            <MoreMenu label="More" size="md" entries={customerMenu} />
            {active && addable.length > 0 && can('control:subscriptions:write') && (
              <Link href={`/customers/${customer.id}/add`} className={buttonVariants()}>
                + Add an app
              </Link>
            )}
          </div>
        }
      />
      {done !== undefined && DONE[done] !== undefined && (
        <Alert tone="success" live="status">
          {DONE[done]}
        </Alert>
      )}

      {customer.tenants.length === 0 && underway.length === 0 && (
        <p className="text-sm text-muted-foreground">
          This customer has no apps yet.{active && ' Press Add an app to add the ones they use.'}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        {customer.tenants.map((tenant) => (
          <AppCard
            key={tenant.id}
            tenant={tenant}
            customer={customer}
            choices={choices}
            cards={changeCardsFor(plans, tenant)}
            detail={details.find((d) => d.tenant.id === tenant.id)}
            deletion={deletions.items.find((d) => d.tenantLinkId === tenant.id)}
            organisation={organisation}
            now={now}
            back={back}
            can={{
              write: can('control:subscriptions:write'),
              licences: can('control:licences:issue'),
            }}
          />
        ))}
      </div>

      {underway.length > 0 && (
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
                {underway.map((o) => (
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
                          {o.afterOnboardingId === null || o.afterOnboardingId === undefined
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
    </Page>
  );
}

type TenantDetail = CustomerDetail['tenants'][number];

const changeCardsFor = (plans: readonly Plan[], tenant: TenantDetail): PlanCard[] => {
  const live = tenant.subscriptions.find((s) => s.status !== 'CANCELLED');
  return live === undefined ? [] : changeCards(plans, tenant.product, live.planVersion.id);
};

const PER: Readonly<Record<string, string>> = { MONTHLY: '/month', YEARLY: '/year' };

const LENGTHS = [
  { months: 1, label: '1 month' },
  { months: 6, label: '6 months' },
  { months: 12, label: '1 year' },
] as const;

/**
 * One app of the customer: the Munaxa symbol in the app's colour, where it runs, its plan and paid
 * time, the buttons for what usually comes next, and a ⋯ menu for the rest. Identifiers are folded
 * away under Technical details, for Munaxa support.
 */
function AppCard({
  tenant,
  customer,
  choices,
  cards,
  detail,
  deletion,
  organisation,
  now,
  back,
  can,
}: {
  tenant: TenantDetail;
  customer: CustomerDetail;
  choices: ReturnType<typeof planChoices>;
  cards: readonly PlanCard[];
  /** The live subscription with its licences (own server only). */
  detail: SubscriptionDetail | undefined;
  /** When this app's data is deleted, once it was cancelled in the cloud. */
  deletion: DataDeletion | undefined;
  organisation: string | undefined;
  now: Date;
  back: string;
  can: { write: boolean; licences: boolean };
}): ReactNode {
  const live = tenant.subscriptions.find((s) => s.status !== 'CANCELLED');
  const ended = live === undefined ? tenant.subscriptions[0] : undefined;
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
  // A deletion still counts only for an ended app (a STOPPED one was overtaken by a new sale).
  const gone = live === undefined && deletion !== undefined && deletion.status !== 'STOPPED';
  const pill =
    live === undefined
      ? gone && deletion.status === 'DONE'
        ? { tone: 'muted' as const, text: 'Data deleted' }
        : gone && deletion.status === 'DELETING'
          ? { tone: 'danger' as const, text: 'Deleting data' }
          : gone
            ? { tone: 'warning' as const, text: 'Export only' }
            : ended !== undefined
              ? { tone: 'muted' as const, text: 'Ended for good' }
              : { tone: 'muted' as const, text: 'No subscription' }
      : paused
        ? { tone: 'danger' as const, text: 'Paused' }
        : daysLate !== null && live.status !== 'TRIAL'
          ? { tone: 'warning' as const, text: 'Payment late' }
          : live.status === 'ACTIVE'
            ? { tone: 'success' as const, text: monthly ? 'Paid monthly' : 'Paid' }
            : {
                tone:
                  live.status === 'TRIAL'
                    ? ('default' as const)
                    : live.status === 'EXPIRED'
                      ? ('danger' as const)
                      : ('warning' as const),
                text: statusWord(live.status),
              };
  const v = live?.planVersion;
  const licences = detail?.licences ?? [];
  const inForce = licences.filter((l) => l.revokedAt === null);

  const menu: MenuEntry[] =
    hidden === null || live === undefined || !active || !can.write
      ? []
      : [
          ...(live.status !== 'EXPIRED' && !own
            ? [
                {
                  id: 'pay',
                  label: 'Change how they pay',
                  hint: monthly ? 'Now: every month' : 'Now: once for the contract',
                  dialog: {
                    title: `How they pay: ${who}`,
                    description:
                      'Control takes no payments. Every month: press Payment received each time they pay, and a late month shows on Home. Once: paid for the whole contract.',
                    action: setPaymentSchedule,
                    confirmLabel: 'Save',
                    hidden,
                    body: (
                      <fieldset className="flex flex-col gap-1.5">
                        <legend className="mb-1.5 text-sm font-medium">They pay</legend>
                        <div className="segment">
                          <label>
                            <input
                              type="radio"
                              name="schedule"
                              value="MONTHLY"
                              defaultChecked={monthly}
                              className="sr-only"
                            />
                            Every month
                          </label>
                          <label>
                            <input
                              type="radio"
                              name="schedule"
                              value="UPFRONT"
                              defaultChecked={!monthly}
                              className="sr-only"
                            />
                            Once for the contract
                          </label>
                        </div>
                      </fieldset>
                    ),
                  },
                } satisfies MenuEntry,
              ]
            : []),
          ...(own && can.licences
            ? [
                {
                  id: 'moved',
                  label: 'Their server moved',
                  hint: 'A new server with its own installation ID',
                  dialog: {
                    title: `Their server moved: ${who}`,
                    description:
                      'Usually nothing is needed: their IT copies the same setup file to the new server. Use this only when the new server has its own installation ID, then download the setup file again.',
                    action: moveServer,
                    confirmLabel: 'Register and make licence',
                    hidden: { ...hidden, tenantLinkId: tenant.id },
                    body: (
                      <Field
                        label="New server's installation ID"
                        htmlFor={`inst-${tenant.id}`}
                        hint="LICENSE_INSTALLATION_ID on the new server. Their IT can read it out."
                        required
                      >
                        <Input
                          id={`inst-${tenant.id}`}
                          name="installationRef"
                          required
                          maxLength={128}
                          className="font-mono"
                        />
                      </Field>
                    ),
                  },
                } satisfies MenuEntry,
                {
                  id: 'code',
                  label: 'Paste an activation code',
                  hint: 'When their server shows a code',
                  dialog: {
                    title: `Activation code: ${who}`,
                    description:
                      'Paste the code their server shows. Control makes its licence; then download the setup file again. A code from a replaced server retires the old one, so the old licence stops working there.',
                    action: activateCode,
                    confirmLabel: 'Make licence',
                    hidden: { back },
                    body: (
                      <Field label="Code" htmlFor={`code-${tenant.id}`} required>
                        <Textarea
                          id={`code-${tenant.id}`}
                          name="code"
                          rows={5}
                          required
                          className="font-mono"
                        />
                      </Field>
                    ),
                  },
                } satisfies MenuEntry,
                {
                  id: 'licences',
                  label: 'Licence history',
                  hint: 'Every licence made for this app',
                  dialog: {
                    title: `Licences: ${who}`,
                    description:
                      'Newest first. The setup file always carries the newest licence for their server.',
                    wide: true,
                    body: <LicenceList licences={licences} product={tenant.product} />,
                  },
                } satisfies MenuEntry,
                ...(inForce.length > 0
                  ? [
                      {
                        id: 'withdraw',
                        label: 'Withdraw a licence',
                        hint: 'Issued by mistake, or the contract ended early',
                        destructive: true,
                        dialog: {
                          title: `Withdraw a licence: ${who}`,
                          description:
                            'A server that is offline keeps using it until it gets the new list of withdrawn licences (download it from Licence history). Kept in History.',
                          action: withdrawLicence,
                          confirmLabel: 'Withdraw',
                          hidden: { back },
                          body: <WithdrawFields licences={inForce} tenantId={tenant.id} />,
                        },
                      } satisfies MenuEntry,
                    ]
                  : []),
              ]
            : []),
          {
            id: 'end',
            label: 'End this app',
            hint: own
              ? 'For good. They keep read access and can export.'
              : 'For good. They can export for 90 days, then the data is deleted.',
            destructive: true,
            dialog: {
              title: `End this app: ${who}`,
              description: own
                ? 'The subscription ends for good: they can still sign in, read and export what they have, but cannot change anything. Their data stays on their server. To stop for a while, use Pause instead.'
                : 'The subscription ends for good: for 90 days they can still sign in to export what they have, but cannot change anything. Then their data in this app is deleted for good (terms of use). Reminders go to the customer email 30 and 7 days before. Starting a new subscription before then keeps everything. To stop for a while, use Pause instead.',
              action: endApp,
              confirmLabel: 'End this app',
              hidden: { ...hidden, own: String(own) },
              body: (
                <Field label="Why (kept in History)" htmlFor={`end-${tenant.id}`} required>
                  <Textarea
                    id={`end-${tenant.id}`}
                    name="reason"
                    rows={2}
                    required
                    minLength={3}
                    maxLength={500}
                  />
                </Field>
              ),
            },
          } satisfies MenuEntry,
        ];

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
        {ended !== undefined && !gone && (
          <p className="text-sm text-muted-foreground">
            {ended.planVersion.plan.name}, ended {longDate(ended.cancelledAt ?? ended.expiresAt)}.
            They can still read and export what they have.
          </p>
        )}
        {ended !== undefined && gone && (
          <DeletionNotice
            deletion={deletion}
            plan={ended.planVersion.plan.name}
            who={who}
            back={back}
            canWrite={can.write}
          />
        )}

        {hidden !== null && live !== undefined && active && (
          <div className="flex flex-wrap gap-2">
            {own && server !== undefined && can.licences && (
              <a href={`/setup-files/${live.id}`} className={buttonVariants('default', 'sm')}>
                ⬇ Setup file
              </a>
            )}
            {can.write && monthly && live.status !== 'TRIAL' && !paused && (
              <PaymentButton who={who} hidden={hidden} />
            )}
            {can.write && paused && (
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
            {can.write && live.status === 'TRIAL' && (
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
            {can.write &&
              ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED'].includes(live.status) && (
                <QuickAction
                  action={extendTerm}
                  label="Renew"
                  title={`Renew: ${who}`}
                  description={
                    own
                      ? 'More time from the end of the current licence, so renewing early loses nothing. A new licence is made for their server; then download the setup file again.'
                      : 'More time from the end of the current contract, so renewing early loses nothing.'
                  }
                  confirmLabel="Renew"
                  hidden={{
                    ...hidden,
                    event: 'RENEW',
                    ...(own && server !== undefined && { installationRef: server.installationRef }),
                  }}
                >
                  <LengthChoice legend="For" options={LENGTHS} defaultValue={12} />
                </QuickAction>
              )}
            {can.write && live.status !== 'EXPIRED' && cards.length > 0 && (
              <QuickAction
                action={changePlanTo}
                label="Change plan"
                title={`Change plan: ${who}`}
                description={`Now on ${v?.plan.name ?? 'a plan'}. The new plan starts today; the ${own ? 'licence' : 'contract'} end stays the same.${own ? ' Then download the setup file again.' : ''}`}
                confirmLabel="Change plan"
                hidden={hidden}
                wide
              >
                <PlanCards cards={cards} name={`plan-${tenant.id}`} />
                <p className="text-sm text-muted-foreground">
                  Going down: if they have more than the new plan allows, the app stops adding more
                  until they are under it. Nothing is deleted.
                </p>
              </QuickAction>
            )}
            {can.write &&
              !paused &&
              ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'TRIAL'].includes(live.status) && (
                <PauseButton who={who} hidden={hidden} />
              )}
            <MoreMenu label={`More for ${shortApp(tenant.product)}`} entries={menu} />
          </div>
        )}

        {live === undefined && active && can.write && options.length > 0 && (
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
          <summary className="cursor-pointer">Technical details (for Munaxa support)</summary>
          <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt>Identifier in {productName(tenant.product)}</dt>
            <dd className="font-mono break-all">{tenant.tenantRef}</dd>
            <dt>Runs on</dt>
            <dd>
              {own
                ? "The customer's own server (licence file)"
                : `Munaxa cloud, server ${tenant.deployment?.name ?? '—'}`}
            </dd>
            {tenant.installations.map((i) => (
              <Fragment key={i.id}>
                <dt>Server ({i.status === 'ACTIVE' ? 'in use' : 'replaced'})</dt>
                <dd className="font-mono break-all">
                  {i.installationRef}, registered {formatDateTime(i.registeredAt)}
                </dd>
              </Fragment>
            ))}
          </dl>
          {live !== undefined && (
            <p className="mt-2">
              <Link href={`/subscriptions/${live.id}`} className="underline">
                Every subscription step, by hand
              </Link>{' '}
              (rarely needed: marking late or ending a term early).
            </p>
          )}
          {tenant.subscriptions.length > (live === undefined ? 0 : 1) && (
            <ul className="mt-2 list-disc ps-5">
              {tenant.subscriptions
                .filter((s) => s.id !== live?.id)
                .map((s) => (
                  <li key={s.id}>
                    Earlier: {s.planVersion.plan.name}, {statusWord(s.status).toLowerCase()},{' '}
                    {longDate(s.cancelledAt ?? s.expiresAt ?? s.trialEndsAt)}
                  </li>
                ))}
            </ul>
          )}
        </details>
      </CardContent>
    </Card>
  );
}

/** The plans to change to, as cards to pick one of (Change plan). */
/**
 * An ended cloud app: until when they can export, when the data is deleted, and the two decisions
 * an operator can make about it (terms of use, section 3).
 */
function DeletionNotice({
  deletion,
  plan,
  who,
  back,
  canWrite,
}: {
  deletion: DataDeletion;
  plan: string;
  who: string;
  back: string;
  canWrite: boolean;
}): ReactNode {
  const hidden = { deletionId: deletion.id, version: deletion.version, back };
  const reminders = [
    deletion.reminded30At !== null ? `30 days before (${longDate(deletion.reminded30At)})` : null,
    deletion.reminded7At !== null ? `7 days before (${longDate(deletion.reminded7At)})` : null,
  ].filter((r): r is string => r !== null);
  const tell: MenuEntry = {
    id: 'told',
    label: 'We told them another way',
    hint: 'No email reached them: nothing is deleted until you say',
    dialog: {
      title: `We told them another way: ${who}`,
      description:
        'Their data is deleted only after they were told. Say how and when you told them; it is then deleted at least 7 days from today.',
      action: markDeletionTold,
      confirmLabel: 'Record',
      hidden,
      body: (
        <Field label="How and when (kept in History)" htmlFor={`told-${deletion.id}`} required>
          <Textarea
            id={`told-${deletion.id}`}
            name="how"
            rows={2}
            required
            minLength={3}
            maxLength={500}
          />
        </Field>
      ),
    },
  };
  const undo: MenuEntry = {
    id: 'undo-early',
    label: 'Undo early deletion',
    hint: `Back to ${longDate(deletion.previousDueAt ?? deletion.dueAt)}`,
    dialog: {
      title: `Undo early deletion: ${who}`,
      description: `Their data is then deleted on ${longDate(deletion.previousDueAt ?? deletion.dueAt)} instead.`,
      action: undoDeleteDataNow,
      confirmLabel: 'Undo',
      hidden,
    },
  };
  const untold = deletion.reminded7At === null && deletion.toldAt === null;
  const entries: MenuEntry[] =
    !canWrite || deletion.status !== 'SCHEDULED'
      ? []
      : deletion.hold
        ? [
            {
              id: 'release',
              label: 'Stop keeping the data',
              hint: 'It is then deleted on its date',
              dialog: {
                title: `Stop keeping the data: ${who}`,
                description: `Kept because: ${deletion.holdReason ?? ''}. Once you stop keeping it, the data is deleted on ${longDate(deletion.dueAt)}, or straight away if that date has passed.`,
                action: releaseDeletion,
                confirmLabel: 'Stop keeping',
                hidden,
              },
            },
          ]
        : [
            ...(deletion.previousDueAt !== null ? [undo] : []),
            ...(untold ? [tell] : []),
            {
              id: 'hold',
              label: 'Keep the data',
              hint: 'The law requires it, or a legal claim is open',
              dialog: {
                title: `Keep the data: ${who}`,
                description:
                  'Nothing is deleted while it is kept. Use this only while the law requires the data or a legal claim is open, and stop keeping it when that ends.',
                action: holdDeletion,
                confirmLabel: 'Keep the data',
                hidden,
                body: (
                  <Field label="Why (kept in History)" htmlFor={`hold-${deletion.id}`} required>
                    <Textarea
                      id={`hold-${deletion.id}`}
                      name="reason"
                      rows={2}
                      required
                      minLength={3}
                      maxLength={500}
                    />
                  </Field>
                ),
              },
            },
            {
              id: 'delete-now',
              label: 'Delete the data early',
              hint: 'Only when the customer asked in writing',
              destructive: true,
              dialog: {
                title: `Delete the data early: ${who}`,
                description:
                  'The app deletes all of their data in 48 hours, instead of on the date, and the customer is emailed now. Until then you can undo it; after that it cannot be undone. Do it only when the customer asked in writing.',
                action: deleteDataNow,
                confirmLabel: 'Delete the data',
                hidden,
                body: (
                  <Field
                    label="Their request (date, who asked, kept in History)"
                    htmlFor={`early-${deletion.id}`}
                    required
                  >
                    <Textarea
                      id={`early-${deletion.id}`}
                      name="reason"
                      rows={2}
                      required
                      minLength={3}
                      maxLength={500}
                    />
                  </Field>
                ),
              },
            },
          ];
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-muted-foreground">
        {plan}, ended {longDate(deletion.cancelledAt)}.{' '}
        {deletion.status === 'DONE'
          ? `Their data was deleted on ${longDate(deletion.completedAt)}.${
              deletion.organisationResult === 'left'
                ? ' Their sign-in organisation was kept: another app or Munaxa still uses it.'
                : ''
            }`
          : deletion.status === 'DELETING'
            ? 'The app is deleting their data now.'
            : deletion.hold
              ? `Export only. Kept past ${longDate(deletion.dueAt)}: ${deletion.holdReason ?? ''}.`
              : `Export only until ${longDate(deletion.dueAt)}; then their data is deleted.`}
      </p>
      {deletion.status === 'SCHEDULED' && reminders.length > 0 && (
        <p className="text-muted-foreground">Reminder emailed {reminders.join(' and ')}.</p>
      )}
      {deletion.status === 'SCHEDULED' && deletion.reminderFailure !== null && untold && (
        <Alert tone="warning">
          Reminder not sent: {deletion.reminderFailure}. Nothing is deleted until they are told: add
          a customer email, or tell them another way and record it under Their data.
        </Alert>
      )}
      {deletion.status === 'SCHEDULED' && deletion.toldAt !== null && (
        <p className="text-muted-foreground">
          Told another way on {longDate(deletion.toldAt)}: {deletion.toldHow ?? ''}.
        </p>
      )}
      {deletion.status === 'DELETING' && deletion.failure !== null && (
        <Alert tone="danger">
          The app could not delete it yet: {deletion.failure}. It tries again.
        </Alert>
      )}
      {entries.length > 0 && (
        <div>
          <MoreMenu label="Their data" size="md" variant="secondary" entries={entries} />
        </div>
      )}
    </div>
  );
}

function PlanCards({ cards, name }: { cards: readonly PlanCard[]; name: string }): ReactNode {
  return (
    <fieldset className="grid gap-3 md:grid-cols-2">
      <legend className="sr-only">New plan</legend>
      {cards.map((c, i) => (
        <label
          key={c.id}
          className="choice flex cursor-pointer flex-col gap-1 rounded-2xl border border-border p-4 has-[:checked]:border-[#2b3a67] has-[:checked]:bg-[#f7f9ff]"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="font-semibold">{c.name}</span>
            <input
              type="radio"
              name="planVersionId"
              value={c.id}
              defaultChecked={i === 0}
              required
              className="size-4 accent-[#2b3a67]"
              aria-describedby={`${name}-${c.id}`}
            />
          </span>
          <span className="text-xl font-semibold" id={`${name}-${c.id}`}>
            {c.price ?? 'No price'}{' '}
            <span className="text-sm font-normal text-muted-foreground">{c.per}</span>
          </span>
          {c.points.length > 0 && (
            <ul className="list-disc ps-5 text-sm text-muted-foreground">
              {c.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </label>
      ))}
    </fieldset>
  );
}

/** Every licence made for an own-server app, newest first, with its file. */
function LicenceList({
  licences,
  product,
}: {
  licences: SubscriptionDetail['licences'];
  product: string;
}): ReactNode {
  if (licences.length === 0)
    return <p className="text-sm text-muted-foreground">No licence has been made yet.</p>;
  return (
    <div className="flex flex-col gap-3">
      <Table>
        <THead>
          <TR>
            <TH>Made</TH>
            <TH>Ends</TH>
            <TH>Server</TH>
            <TH />
          </TR>
        </THead>
        <TBody>
          {[...licences]
            .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
            .map((l) => (
              <TR key={l.id}>
                <TD>{longDate(l.issuedAt)}</TD>
                <TD>{longDate(l.expiresAt)}</TD>
                <TD className="font-mono text-xs">
                  {l.installation === null
                    ? 'any (first start)'
                    : `…${l.installation.installationRef.slice(-6)}`}
                </TD>
                <TD>
                  {l.revokedAt === null ? (
                    <a href={`/licences/${l.id}/download`} className="underline">
                      Download
                    </a>
                  ) : (
                    <Badge tone="muted">Withdrawn</Badge>
                  )}
                </TD>
              </TR>
            ))}
        </TBody>
      </Table>
      <p className="text-sm">
        <a href={`/products/${product}/revocation-list`} download className="underline">
          Download the list of withdrawn {shortApp(product)} licences
        </a>{' '}
        <span className="text-muted-foreground">
          for a server that is offline: it goes next to the licence file.
        </span>
      </p>
    </div>
  );
}

function WithdrawFields({
  licences,
  tenantId,
}: {
  licences: SubscriptionDetail['licences'];
  tenantId: string;
}): ReactNode {
  return (
    <>
      <Field label="Licence" htmlFor={`wl-${tenantId}`} required>
        <Select id={`wl-${tenantId}`} name="licenceId" required>
          {licences.map((l) => (
            <option key={l.id} value={l.id}>
              Made {longDate(l.issuedAt)}, ends {longDate(l.expiresAt)}
              {l.installation === null
                ? ''
                : `, server …${l.installation.installationRef.slice(-6)}`}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Why" htmlFor={`wc-${tenantId}`} required>
        <Select id={`wc-${tenantId}`} name="category" required>
          <option value="ISSUED_IN_ERROR">Made by mistake</option>
          <option value="CONTRACT_ENDED">The contract ended early</option>
          <option value="SUPERSEDED">A newer licence replaces it</option>
          <option value="KEY_COMPROMISE">Munaxa's signing key was exposed</option>
        </Select>
      </Field>
      <Field label="In a few words (kept in History)" htmlFor={`wr-${tenantId}`} required>
        <Input id={`wr-${tenantId}`} name="reason" required minLength={3} maxLength={500} />
      </Field>
    </>
  );
}

function CustomerFields({ customer }: { customer: CustomerDetail }): ReactNode {
  return (
    <>
      <Field label="Customer name" htmlFor="edit-name" required>
        <Input id="edit-name" name="name" required maxLength={200} defaultValue={customer.name} />
      </Field>
      <Field label="Legal name" htmlFor="edit-legal" hint="Only if it differs, for contracts.">
        <Input
          id="edit-legal"
          name="legalName"
          maxLength={300}
          defaultValue={customer.legalName ?? ''}
        />
      </Field>
      <Field label="Country" htmlFor="edit-country">
        <Select id="edit-country" name="country" defaultValue={customer.country ?? ''}>
          <option value="">Not recorded</option>
          {countries().map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Contact email" htmlFor="edit-email">
        <Input
          id="edit-email"
          name="contactEmail"
          type="email"
          maxLength={320}
          defaultValue={customer.contactEmail ?? ''}
        />
      </Field>
    </>
  );
}

function LinkFields({ deployments }: { deployments: readonly Deployment[] }): ReactNode {
  return (
    <>
      <Field label="App" htmlFor="link-product" required>
        <Select id="link-product" name="product" required>
          <option value="school">Munaxa School</option>
          <option value="work">Munaxa Work</option>
          <option value="docs">Munaxa Docs</option>
        </Select>
      </Field>
      <Field label="Identifier" htmlFor="link-ref" required>
        <Input id="link-ref" name="tenantRef" required maxLength={128} className="font-mono" />
      </Field>
      <Field label="Name to show" htmlFor="link-name" required>
        <Input id="link-name" name="displayName" required maxLength={200} />
      </Field>
      <Field label="Runs on" htmlFor="link-type" required>
        <Select id="link-type" name="deploymentType" defaultValue="ON_PREMISES">
          <option value="ON_PREMISES">The customer&apos;s own server (licence file)</option>
          <option value="SAAS">Munaxa cloud</option>
        </Select>
      </Field>
      <Field
        label="Cloud server"
        htmlFor="link-dep"
        hint="Munaxa cloud only: the same app's server."
      >
        <Select id="link-dep" name="deploymentId">
          <option value="">—</option>
          {deployments.map((d) => (
            <option key={d.id} value={d.id}>
              {productName(d.product)}: {d.name}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}
