import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { OperatorPrincipal } from '../auth/principal';
import { conflict, invalid, notFound } from '../core/errors';
import { newTimeOrderedId } from '../core/ids';
import { PrismaService, type Transaction } from '../core/prisma.service';
import type { Product } from '../core/products';
import { LicensingService } from '../licensing/licensing.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { SubscriptionsService, type PaymentSchedule } from '../subscriptions/subscriptions.service';
import { CustomersService, type CustomerInput } from './customers.service';

/** Which plan to start, and how. Optional: an app can be added now and sold later. */
export interface SetupPlan {
  readonly planVersionId: string;
  readonly start: 'TRIAL' | 'ACTIVE';
  /** How the customer pays, once paying. Recorded only; Control takes no payments. */
  readonly paymentSchedule?: PaymentSchedule | undefined;
  /** How long the paid term (or own-server licence) runs, in months, when it starts paid. */
  readonly contractMonths?: number | undefined;
}

/** The customer's administrator, invited by email to the customer's Munaxa organisation. */
export interface SetupAdministrator {
  readonly email: string;
  readonly firstName?: string | undefined;
  readonly lastName?: string | undefined;
}

/**
 * One app for the customer.
 *
 * - **Docs or Work**: the organisation the product reported (a tenant sighting), so the operator
 *   picks it by name and never types its identifier.
 * - **School**: a new school, made by the School deployment (the onboarding request).
 */
export type SetupApp =
  | {
      readonly product: 'docs' | 'work';
      readonly sightingId: string;
      readonly displayName?: string | undefined;
      readonly plan?: SetupPlan | undefined;
    }
  | {
      /**
       * Docs or Work in the Munaxa cloud, made for the customer: its deployment creates the
       * organisation (or joins the one this setup makes for another app) and invites the
       * administrator, as School does. No first sign-in is needed.
       */
      readonly product: 'docs' | 'work';
      readonly kind: 'NEW_CLOUD';
      readonly deploymentId?: string | undefined;
      readonly organisation: string;
      /**
       * Joins the customer's own organisation, made earlier ("Add an app", 20 Dec 2026): one it
       * already has in Docs or Work, or one Control made for it. Checked like a school's.
       */
      readonly existingOrganisation?: boolean | undefined;
      readonly displayName?: string | undefined;
      readonly administrator: SetupAdministrator;
      readonly plan?: SetupPlan | undefined;
    }
  | {
      /**
       * Any app on the customer's own server: the tenant (with an identifier Control chooses), the
       * subscription, the server's installation and a licence bound to it, all at once. The
       * operator then downloads one setup file for the customer's IT team.
       */
      readonly product: Product;
      readonly kind: 'OWN_SERVER';
      readonly displayName?: string | undefined;
      readonly plan: SetupPlan;
    }
  | {
      readonly product: 'school';
      /** Optional when there is exactly one School deployment: that one serves it. */
      readonly deploymentId?: string | undefined;
      readonly slug: string;
      readonly name: string;
      readonly organisation?: string | undefined;
      readonly existingOrganisation?: boolean | undefined;
      readonly administrator: SetupAdministrator;
      readonly plan?: SetupPlan | undefined;
    };

const isOwnServer = (app: SetupApp): app is Extract<SetupApp, { kind: 'OWN_SERVER' }> =>
  'kind' in app && app.kind === 'OWN_SERVER';
const isNewCloud = (app: SetupApp): app is Extract<SetupApp, { kind: 'NEW_CLOUD' }> =>
  'kind' in app && app.kind === 'NEW_CLOUD';

export interface SetupResult {
  readonly customerId: string;
  /** Docs and Work, linked now, each with the subscription started for it (or null). */
  readonly tenants: readonly {
    readonly product: Product;
    readonly tenantLinkId: string;
    readonly subscriptionId: string | null;
  }[];
  /** Cloud apps asked for now (School, and Docs or Work made for the customer). */
  readonly onboardings: readonly { readonly product: Product; readonly onboardingId: string }[];
  /** Apps on the customer's own server, each with the licence its setup file carries. */
  readonly ownServer: readonly {
    readonly product: Product;
    readonly tenantLinkId: string;
    readonly subscriptionId: string;
    readonly installationRef: string;
    readonly licenceId: string;
  }[];
}

/**
 * The guided "New customer" (and "Add an app") flow in one call: the customer, the organisations it
 * already has in Docs or Work, the school it wants, and a subscription for each — in **one**
 * transaction, so a refusal anywhere leaves nothing half made for the operator to tidy up.
 *
 * It adds no new power: every step is the same service call, with the same checks and the same
 * audit entries, as the separate pages make. Docs and Work go first, so a school that joins the
 * customer's existing organisation (Identity ADR-0011) finds the Docs or Work link that allows it.
 */
@Injectable()
export class CustomerSetupService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(SubscriptionsService) private readonly subscriptions: SubscriptionsService,
    @Inject(OnboardingService) private readonly onboarding: OnboardingService,
    @Inject(LicensingService) private readonly licensing: LicensingService,
  ) {}

  /** A new customer with its apps. */
  setUp(
    principal: OperatorPrincipal,
    customer: CustomerInput,
    apps: readonly SetupApp[],
    requestId?: string,
  ): Promise<SetupResult> {
    checkApps(apps);
    return raced(
      this.prisma.$transaction(async (tx) => {
        const created = await this.customers.createIn(tx, principal, customer, requestId);
        return this.addIn(tx, principal, created.id, apps, requestId);
      }),
    );
  }

  /** More apps for an existing customer. */
  add(
    principal: OperatorPrincipal,
    customerId: string,
    apps: readonly SetupApp[],
    requestId?: string,
  ): Promise<SetupResult> {
    checkApps(apps);
    return raced(
      this.prisma.$transaction((tx) => this.addIn(tx, principal, customerId, apps, requestId)),
    );
  }

  private async addIn(
    tx: Transaction,
    principal: OperatorPrincipal,
    customerId: string,
    apps: readonly SetupApp[],
    requestId?: string,
  ): Promise<SetupResult> {
    const customerName = async () =>
      (await tx.customer.findUnique({ where: { id: customerId }, select: { name: true } }))?.name ??
      customerId;
    const tenants: { product: Product; tenantLinkId: string; subscriptionId: string | null }[] = [];
    const onboardings: { product: Product; onboardingId: string }[] = [];
    const ownServer: {
      product: Product;
      tenantLinkId: string;
      subscriptionId: string;
      installationRef: string;
      licenceId: string;
    }[] = [];
    // Docs and Work first (by sighting, then made new), then School: a school joining the
    // customer's organisation needs a Docs or Work tenant linked, or asked for in this call.
    const rank = (a: SetupApp) =>
      isOwnServer(a) ? 0 : a.product === 'school' ? 3 : isNewCloud(a) ? 2 : 1;
    const ordered = [...apps].sort((a, b) => rank(a) - rank(b));
    // The first cloud app asked for here makes the customer's organisation; the others join it and
    // wait for it (Identity ADR-0011: one organisation per customer).
    let primary: { onboardingId: string; organisation: string } | null = null;
    for (const app of ordered) {
      if (isOwnServer(app)) {
        ownServer.push(await this.ownServerIn(tx, principal, customerId, app, requestId));
        continue;
      }
      if (isNewCloud(app) || app.product === 'school') {
        const asked = app.organisation;
        // A second cloud app made here joins the first one's organisation, once that one is made.
        const joins = primary;
        if (joins !== null && asked !== undefined && asked !== joins.organisation) {
          throw invalid(
            `Every cloud app of one customer uses one organisation: ${joins.organisation}.`,
            { field: 'organisation' },
          );
        }
        const school = app.product === 'school' ? app : null;
        const joinsOwn = app.existingOrganisation === true;
        if (joins === null && joinsOwn) {
          await this.checkOwnOrganisation(tx, customerId, app.organisation);
        }
        const deploymentId = app.deploymentId ?? (await this.onlyDeployment(tx, app.product));
        const row = await this.onboarding.requestIn(
          tx,
          principal,
          {
            product: app.product,
            deploymentId,
            customerId,
            slug: school !== null ? school.slug : asked!,
            name:
              school !== null
                ? school.name
                : (('displayName' in app ? app.displayName : undefined) ?? (await customerName())),
            organisation: joins !== null ? joins.organisation : asked,
            existingOrganisation: joins !== null || joinsOwn,
            ...(joins !== null && { after: joins.onboardingId }),
            administrator: app.administrator,
            plan: app.plan,
          },
          requestId,
        );
        if (primary === null) primary = { onboardingId: row.id, organisation: row.organisation };
        onboardings.push({ product: app.product, onboardingId: row.id });
        continue;
      }
      // The sighting, read in this transaction: what the product's own credential reported.
      const sighting = await tx.tenantSighting.findUnique({ where: { id: app.sightingId } });
      if (sighting === null || sighting.product !== app.product) {
        throw notFound(`That ${app.product === 'docs' ? 'Docs' : 'Work'} organisation`);
      }
      const taken = await tx.tenantLink.findUnique({
        where: { product_tenantRef: { product: sighting.product, tenantRef: sighting.tenantRef } },
        select: { customerId: true },
      });
      if (taken !== null) {
        throw conflict(
          'DUPLICATE',
          taken.customerId === customerId
            ? 'This customer already has that organisation.'
            : 'That organisation already belongs to another customer.',
        );
      }
      const tenant = await this.customers.linkTenantIn(
        tx,
        principal,
        customerId,
        {
          product: app.product,
          tenantRef: sighting.tenantRef,
          deploymentType: 'SAAS',
          deploymentId: sighting.deploymentId,
          // The product's own name for it; failing that the customer's, never a bare identifier.
          displayName: app.displayName ?? sighting.label ?? (await customerName()),
        },
        requestId,
        sighting.id,
      );
      const subscriptionId =
        app.plan === undefined
          ? null
          : await this.subscriptions.createIn(
              tx,
              principal,
              {
                tenantLinkId: tenant.id,
                planVersionId: app.plan.planVersionId,
                start: app.plan.start,
                paymentSchedule: app.plan.paymentSchedule,
                contractMonths: app.plan.contractMonths,
              },
              requestId,
            );
      tenants.push({ product: app.product, tenantLinkId: tenant.id, subscriptionId });
    }
    return { customerId, tenants, onboardings, ownServer };
  }

  /**
   * An app on the customer's own server, ready to hand over: the tenant (named here, a UUIDv7 the
   * server is set up with), its subscription, the server's installation and a licence bound to it.
   * Each step is the same call the separate pages make, with the same checks and audit entries.
   */
  private async ownServerIn(
    tx: Transaction,
    principal: OperatorPrincipal,
    customerId: string,
    app: Extract<SetupApp, { kind: 'OWN_SERVER' }>,
    requestId?: string,
  ) {
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: { name: true },
    });
    const label = { docs: 'Docs', work: 'Work', school: 'School' }[app.product];
    const tenant = await this.customers.linkTenantIn(
      tx,
      principal,
      customerId,
      {
        product: app.product,
        tenantRef: newTimeOrderedId(),
        deploymentType: 'ON_PREMISES',
        displayName: app.displayName ?? `${customer?.name ?? customerId} ${label}`.slice(0, 200),
      },
      requestId,
    );
    const subscriptionId = await this.subscriptions.createIn(
      tx,
      principal,
      {
        tenantLinkId: tenant.id,
        planVersionId: app.plan.planVersionId,
        start: app.plan.start,
        paymentSchedule: app.plan.paymentSchedule,
        contractMonths: app.plan.contractMonths,
      },
      requestId,
    );
    // The server's identifier, chosen here and written into the setup file: nothing to type.
    const installationRef = `${app.product}-${newTimeOrderedId()}`;
    await this.licensing.registerIn(tx, principal, tenant, installationRef, requestId);
    const licence = await this.licensing.issueIn(
      tx,
      principal,
      subscriptionId,
      { installationRef },
      requestId,
    );
    return {
      product: app.product,
      tenantLinkId: tenant.id,
      subscriptionId,
      installationRef,
      licenceId: licence.id,
    };
  }

  /**
   * A school joins an existing organisation only when it is the one this customer's own Docs or
   * Work reported (its label), and no other customer's Docs or Work reported it. Stricter than the
   * onboarding route by design: here the Docs or Work link may have been made in this same call,
   * so the organisation is tied to that link rather than taken on the operator's word (review M1).
   */
  private async checkOwnOrganisation(
    tx: Transaction,
    customerId: string,
    organisation: string | undefined,
  ): Promise<void> {
    const reported = (await this.reportedOrganisations(tx)).map((r) => ({
      customerId: r.customerId,
      label: r.label.toLowerCase(),
    }));
    // Also the organisation Control itself had made for this customer (a finished request that
    // made a new one, not joined one): tied to the customer by Control's own record.
    const made = await tx.tenantOnboarding.findMany({
      where: { customerId, status: 'DONE', existingOrganisation: false },
      select: { organisation: true },
    });
    const own = [
      ...new Set([
        ...reported.filter((r) => r.customerId === customerId).map((r) => r.label),
        ...made.map((m) => m.organisation),
      ]),
    ];
    if (organisation === undefined || !own.includes(organisation)) {
      throw invalid(
        own.length === 0
          ? 'This customer has no Munaxa organisation yet, so the app cannot join one; leave it to have its own.'
          : `The app can join only this customer's own organisation: ${own.join(', ')}.`,
        { field: 'organisation' },
      );
    }
    // Another customer's: reported for its Docs or Work, or named by one of its apps, however the
    // app was linked (by sighting or by an entered identifier).
    const elsewhere = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM tenant_link
      WHERE customer_id <> ${customerId}::uuid
        AND (lower(tenant_ref) = ${organisation} OR lower(display_name) = ${organisation})`;
    if (
      reported.some((r) => r.label === organisation && r.customerId !== customerId) ||
      Number(elsewhere[0]?.n ?? 0) > 0
    ) {
      throw conflict(
        'ORGANISATION_OF_ANOTHER_CUSTOMER',
        "That organisation was reported for another customer's Docs or Work.",
      );
    }
  }

  /** Each linked Docs or Work tenant's reported organisation name, with its customer. */
  private async reportedOrganisations(tx: Transaction) {
    return tx.$queryRaw<{ customerId: string; label: string }[]>`
      SELECT l.customer_id::text AS "customerId", s.label AS label
      FROM tenant_link l
      JOIN tenant_sighting s
        ON s.product = l.product AND s.tenant_ref = l.tenant_ref AND s.deployment_id = l.deployment_id
      WHERE l.product IN ('docs', 'work') AND s.label IS NOT NULL`;
  }

  /** The product's cloud deployment, when there is exactly one; otherwise the operator chooses. */
  private async onlyDeployment(tx: Transaction, product: Product): Promise<string> {
    const label = { docs: 'Docs', work: 'Work', school: 'School' }[product];
    const deployments = await tx.productDeployment.findMany({
      where: { product },
      select: { id: true },
      take: 2,
    });
    if (deployments.length === 0) {
      throw invalid(`There is no ${label} cloud deployment yet, so nothing can be made there.`, {
        field: 'deploymentId',
      });
    }
    if (deployments.length > 1) {
      throw invalid(
        `There is more than one ${label} deployment: choose the one for this customer.`,
        {
          field: 'deploymentId',
        },
      );
    }
    return deployments[0]!.id;
  }
}

/** A race on a unique key (another operator made the same thing a moment ago), said in words. */
async function raced<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw conflict(
        'DUPLICATE',
        'Someone created the same school, organisation or app a moment ago. Reload the page and check.',
      );
    }
    throw error;
  }
}

function checkApps(apps: readonly SetupApp[]): void {
  const products = apps.map((a) => a.product);
  if (new Set(products).size !== products.length) {
    throw invalid('Each app once: one Docs, one Work and one School at most.');
  }
  // One organisation per customer: every cloud app made here names the same one.
  const organisations = new Set(
    apps
      .filter((a) => isNewCloud(a) || (a.product === 'school' && !isOwnServer(a)))
      .map((a) => ('organisation' in a ? a.organisation : undefined))
      .filter((o): o is string => o !== undefined),
  );
  if (organisations.size > 1) {
    throw invalid('Every cloud app of one customer uses one organisation.', {
      field: 'organisation',
    });
  }
}
