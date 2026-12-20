/** The API's response shapes the portal reads. The API is the contract; these only name it. */
export interface Customer {
  id: string;
  name: string;
  legalName: string | null;
  country: string | null;
  contactEmail: string | null;
  status: 'ACTIVE' | 'CLOSED';
  version: number;
  createdAt: string;
  _count?: { tenants: number };
}

/** One app of a customer, as the Customers list shows it (20 Dec 2026). */
export interface CustomerApp {
  tenantLinkId: string;
  product: string;
  where: 'CLOUD' | 'OWN_SERVER';
  subscription: {
    id: string;
    /** As it is now (a trial past its end reads as ended). */
    status: string;
    paymentSchedule: 'MONTHLY' | 'UPFRONT' | null;
    paidUntil: string | null;
    late: boolean;
    daysLate: number;
    trialEndsAt: string | null;
    expiresAt: string | null;
  } | null;
}

export const CUSTOMER_FILTERS = [
  'late',
  'trial',
  'ending',
  'paused',
  'own-server',
  'closed',
] as const;
export type CustomerFilter = (typeof CUSTOMER_FILTERS)[number];

export interface CustomerList {
  items: (Customer & { apps: CustomerApp[] })[];
  total: number;
  offset: number;
  counts: Record<'active' | CustomerFilter, number>;
}

export interface Deployment {
  id: string;
  product: string;
  name: string;
  createdAt: string;
  credentials: {
    id: string;
    label: string;
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
  }[];
  _count: { tenants: number };
  /** Where Control delivers this deployment's new credentials, or null: shown once to copy. */
  delivery: { secretName: string } | null;
}

export interface PlanVersion {
  id: string;
  planId: string;
  version: number;
  state: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  features: string[];
  limits: Record<string, number | null>;
  priceMinor: number | null;
  currency: string | null;
  billingPeriod: 'MONTHLY' | 'YEARLY' | null;
  trialDays: number;
  graceDays: number;
  publishedAt: string | null;
  _count?: { subscriptions: number };
}

export interface Plan {
  id: string;
  product: string;
  code: string;
  name: string;
  description: string | null;
  versions: PlanVersion[];
}

export interface Installation {
  id: string;
  installationRef: string;
  status: 'ACTIVE' | 'REPLACED';
  registeredAt: string;
  replacedAt: string | null;
}

export interface SubscriptionSummary {
  id: string;
  status: string;
  version: number;
  startsAt: string;
  trialEndsAt: string | null;
  expiresAt: string | null;
  graceUntil: string | null;
  cancelledAt: string | null;
  paymentSchedule?: 'MONTHLY' | 'UPFRONT' | null;
  paidUntil?: string | null;
  planVersion: PlanVersion & { plan: Plan };
  tenant?: Tenant & { customer: Customer; installations?: Installation[] };
  /** The newest licence still in force (own server), from the list. */
  licences?: { id: string; expiresAt: string | null; issuedAt: string }[];
}

export interface Tenant {
  id: string;
  customerId: string;
  product: string;
  tenantRef: string;
  deploymentType: 'SAAS' | 'ON_PREMISES';
  deploymentId: string | null;
  displayName: string;
  deployment?: { id: string; name: string } | null;
}

/** A tenant a product deployment asked about that no customer holds yet. */
export interface TenantSighting {
  id: string;
  product: string;
  tenantRef: string;
  /** The product's own name for the tenant, as it reported it. Informational. */
  label: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  deployment: { id: string; name: string; product: string };
}

export interface CustomerDetail extends Customer {
  tenants: (Tenant & {
    subscriptions: SubscriptionSummary[];
    installations: Installation[];
    /** The name the product reported for this tenant (Docs: its organisation key), or null. */
    reportedLabel: string | null;
  })[];
}

export interface SubscriptionDetail extends SubscriptionSummary {
  suspendedFrom: string | null;
  effectiveStatus: string;
  allowedEvents: string[];
  tenant: Tenant & { customer: Customer; deployment: { id: string; name: string } | null };
  events: {
    id: number;
    event: string;
    fromStatus: string | null;
    toStatus: string;
    reason: string | null;
    actor: string;
    createdAt: string;
  }[];
  licences: {
    id: string;
    kid: string;
    issuedAt: string;
    expiresAt: string | null;
    supersedesId: string | null;
    revokedAt: string | null;
    installation: Installation | null;
  }[];
  entitlements: { features: string[]; limits: Record<string, number | null> };
}

export interface AuditEvent {
  id: number;
  at: string;
  actorKind: string;
  actor: string;
  action: string;
  product: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  payload: Record<string, unknown>;
}

export interface Dashboard {
  activeCustomers: number;
  subscriptionsByStatus: Record<string, number>;
  tenantsByProduct: Record<string, number>;
  expiringWithin30Days: number;
  licencesExpiringWithin30Days: number;
  /** Apps on customers' own servers (licence files). */
  ownServerApps: number;
  /** Monthly payments past due. */
  latePayments: number;
}

/** One line of Home's "Needs you" list (`GET /admin/reports/needs-you`). */
export interface NeedsYouItem {
  kind: 'LATE_PAYMENT' | 'SETUP_FAILED' | 'TRIAL_ENDING' | 'TERM_ENDING' | 'PAUSED';
  customer: { id: string; name: string };
  product: string;
  where: 'CLOUD' | 'OWN_SERVER';
  tenantLinkId: string | null;
  subscriptionId: string | null;
  onboardingId: string | null;
  version: number | null;
  status: string | null;
  plan: string | null;
  /** Paid until (late, paused), trial or term end, or when the set-up failed. */
  date: string | null;
  daysLate: number;
  failure: string | null;
}

/** How a subscription is paid: recorded by hand; Control takes no payments. */
export interface PaymentState {
  schedule: 'MONTHLY' | 'UPFRONT' | null;
  paidUntil: string | null;
  late: boolean;
  daysLate: number;
}

/** When a cancelled cloud app's data is deleted (`GET /admin/deletions`). */
export interface DataDeletion {
  id: string;
  tenantLinkId: string;
  customerId: string;
  product: string;
  status: 'SCHEDULED' | 'STOPPED' | 'DELETING' | 'DONE';
  cancelledAt: string;
  dueAt: string;
  hold: boolean;
  holdReason: string | null;
  reminded30At: string | null;
  reminded7At: string | null;
  reminderFailure: string | null;
  earlyReason: string | null;
  /** Set while a delete-now waits its 48 hours: the date it replaced. */
  previousDueAt: string | null;
  toldAt: string | null;
  toldHow: string | null;
  /** What Identity did with their sign-in organisation, as the app reported it. */
  organisationResult: 'erased' | 'closed' | 'left' | 'gone' | 'none' | 'not-ours' | null;
  completedAt: string | null;
  failure: string | null;
  version: number;
}

export interface Onboarding {
  id: string;
  product: string;
  tenantSlug: string;
  displayName: string;
  organisation: string;
  /** Whether the app joined an organisation that was already there (false: this request made it). */
  existingOrganisation?: boolean;
  /** Another app of the same setup that makes the shared organisation first, or null. */
  afterOnboardingId?: string | null;
  status: 'PENDING' | 'DONE' | 'FAILED';
  failure: string | null;
  invitation: string | null;
  attempts: number;
  version: number;
  createdAt: string;
  completedAt: string | null;
  customer: { id: string; name: string };
  deployment: { id: string; name: string; product: string };
  planVersion: { id: string; version: number; plan: { name: string } } | null;
}
