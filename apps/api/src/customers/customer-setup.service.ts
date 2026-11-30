import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { OperatorPrincipal } from '../auth/principal';
import { conflict, invalid, notFound } from '../core/errors';
import { PrismaService, type Transaction } from '../core/prisma.service';
import type { Product } from '../core/products';
import { OnboardingService } from '../onboarding/onboarding.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CustomersService, type CustomerInput } from './customers.service';

/** Which plan to start, and how. Optional: an app can be added now and sold later. */
export interface SetupPlan {
  readonly planVersionId: string;
  readonly start: 'TRIAL' | 'ACTIVE';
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
      readonly product: 'school';
      /** Optional when there is exactly one School deployment: that one serves it. */
      readonly deploymentId?: string | undefined;
      readonly slug: string;
      readonly name: string;
      readonly organisation?: string | undefined;
      readonly existingOrganisation?: boolean | undefined;
      readonly administrator: {
        readonly email: string;
        readonly firstName?: string | undefined;
        readonly lastName?: string | undefined;
      };
      readonly plan?: SetupPlan | undefined;
    };

export interface SetupResult {
  readonly customerId: string;
  /** Docs and Work, linked now, each with the subscription started for it (or null). */
  readonly tenants: readonly {
    readonly product: Product;
    readonly tenantLinkId: string;
    readonly subscriptionId: string | null;
  }[];
  /** School, asked for now; the School deployment makes it within a minute. */
  readonly onboardings: readonly { readonly product: Product; readonly onboardingId: string }[];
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
    // Docs and Work first: a school joining the customer's organisation needs one of them linked.
    const ordered = [...apps].sort(
      (a, b) => Number(a.product === 'school') - Number(b.product === 'school'),
    );
    for (const app of ordered) {
      if (app.product === 'school') {
        if (app.existingOrganisation === true) {
          await this.checkOwnOrganisation(tx, customerId, app.organisation);
        }
        const deploymentId = app.deploymentId ?? (await this.onlySchoolDeployment(tx));
        const row = await this.onboarding.requestIn(
          tx,
          principal,
          {
            product: 'school',
            deploymentId,
            customerId,
            slug: app.slug,
            name: app.name,
            organisation: app.organisation,
            existingOrganisation: app.existingOrganisation,
            administrator: app.administrator,
            plan: app.plan,
          },
          requestId,
        );
        onboardings.push({ product: 'school', onboardingId: row.id });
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
              },
              requestId,
            );
      tenants.push({ product: app.product, tenantLinkId: tenant.id, subscriptionId });
    }
    return { customerId, tenants, onboardings };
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
    const own = reported.filter((r) => r.customerId === customerId).map((r) => r.label);
    if (organisation === undefined || !own.includes(organisation)) {
      throw invalid(
        own.length === 0
          ? "This customer's Docs and Work have reported no organisation name, so the school cannot join one; leave it to have its own."
          : `The school can join only this customer's own organisation: ${own.join(', ')}.`,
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

  /** The School deployment, when there is exactly one; otherwise the operator chooses. */
  private async onlySchoolDeployment(tx: Transaction): Promise<string> {
    const deployments = await tx.productDeployment.findMany({
      where: { product: 'school' },
      select: { id: true },
      take: 2,
    });
    if (deployments.length === 0) {
      throw invalid('There is no School deployment yet, so no school can be made.', {
        field: 'deploymentId',
      });
    }
    if (deployments.length > 1) {
      throw invalid('There is more than one School deployment: choose the one for this school.', {
        field: 'deploymentId',
      });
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
}
