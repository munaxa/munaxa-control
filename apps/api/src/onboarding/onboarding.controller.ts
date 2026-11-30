import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';

import {
  CurrentOperator,
  CurrentService,
  ForOperators,
  ForServices,
  RequestId,
  RequirePermission,
} from '../auth/decorators';
import { ControlPermission } from '../auth/permissions';
import type { OperatorPrincipal, ServicePrincipal } from '../auth/principal';
import { pageSchema, uuidParam } from '../core/http';
import { productSchema } from '../core/products';
import { ZodPipe } from '../core/validation';
import { OnboardingService } from './onboarding.service';

/** School's own school-code grammar (`provision-school.ts`). */
export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/, 'lowercase letters, digits and "-"');
/** Identity's organisation-key grammar for one it creates (3-64 characters). */
export const organisation = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/, '3-64 lowercase letters, digits and "-"');
export const name = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // No control characters (a code-point check: a regular expression of them trips the linter).
    .refine((value) => [...value].every((c) => c.charCodeAt(0) >= 0x20), 'no control characters');

const requestBody = z
  .object({
    product: productSchema,
    deploymentId: z.string().uuid(),
    customerId: z.string().uuid().optional(),
    customer: z
      .object({
        name: name(200),
        legalName: name(300).optional(),
        country: z
          .string()
          .regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2')
          .optional(),
        contactEmail: z.string().email().max(320).optional(),
      })
      .strict()
      .optional(),
    tenant: z.object({ slug, name: name(200) }).strict(),
    organisation: organisation.optional(),
    /** The organisation is the customer's existing one (Docs or Work): School joins it. */
    existingOrganisation: z.boolean().optional(),
    administrator: z
      .object({
        email: z.string().trim().email().max(254),
        firstName: name(100).optional(),
        lastName: name(100).optional(),
      })
      .strict(),
    plan: z
      .object({ planVersionId: z.string().uuid(), start: z.enum(['TRIAL', 'ACTIVE']) })
      .strict()
      .optional(),
  })
  .strict();

const listQuery = pageSchema.extend({
  status: z.enum(['PENDING', 'DONE', 'FAILED']).optional(),
  customerId: z.string().uuid().optional(),
});

/** What the product says happened. Codes and outcomes only: never a message, address or secret. */
const reportBody = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('done'),
      tenantId: z.string().min(1).max(128),
      invitation: z.enum([
        'invited',
        'reinvited',
        'exists',
        'company-sign-in',
        'disabled',
        'recently',
        'refused',
        'unavailable',
      ]),
    })
    .strict(),
  z
    .object({
      outcome: z.literal('failed'),
      reason: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, 'an UPPER_CASE code'),
    })
    .strict(),
]);

/** The operator's side: ask for a new school, see how each is going, try a failed one again. */
@Controller({ path: 'admin/onboardings' })
@ForOperators()
export class OnboardingAdminController {
  constructor(@Inject(OnboardingService) private readonly onboarding: OnboardingService) {}

  @Get()
  @RequirePermission(ControlPermission.CUSTOMERS_READ)
  async list(@Query(new ZodPipe(listQuery)) query: z.infer<typeof listQuery>) {
    const [items, total] = await this.onboarding.list(query);
    return { items, total, limit: query.limit, offset: query.offset };
  }

  @Post()
  @RequirePermission(ControlPermission.CUSTOMERS_WRITE, ControlPermission.SUBSCRIPTIONS_WRITE)
  request(
    @CurrentOperator() operator: OperatorPrincipal,
    @Body(new ZodPipe(requestBody)) body: z.infer<typeof requestBody>,
    @RequestId() requestId?: string,
  ) {
    return this.onboarding.request(
      operator,
      {
        product: body.product,
        deploymentId: body.deploymentId,
        customerId: body.customerId,
        customer: body.customer,
        slug: body.tenant.slug,
        name: body.tenant.name,
        organisation: body.organisation,
        existingOrganisation: body.existingOrganisation,
        administrator: body.administrator,
        plan: body.plan,
      },
      requestId,
    );
  }

  @Post(':id/retry')
  // As much as asking in the first place: a retried request can still start a subscription.
  @RequirePermission(ControlPermission.CUSTOMERS_WRITE, ControlPermission.SUBSCRIPTIONS_WRITE)
  retry(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @RequestId() requestId?: string,
  ) {
    return this.onboarding.retry(operator, id, requestId);
  }
}

/** The deployment's side, with its own service credential: what to make, and what it made. */
@Controller({ path: 'products/:product/onboardings' })
@ForServices()
export class OnboardingProductsController {
  constructor(@Inject(OnboardingService) private readonly onboarding: OnboardingService) {}

  @Get()
  async pending(
    @CurrentService() service: ServicePrincipal,
    @Param('product', new ZodPipe(productSchema)) product: string,
  ) {
    return { items: await this.onboarding.pendingFor(service, product) };
  }

  @Post(':id')
  report(
    @CurrentService() service: ServicePrincipal,
    @Param('product', new ZodPipe(productSchema)) product: string,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(reportBody)) body: z.infer<typeof reportBody>,
    @RequestId() requestId?: string,
  ) {
    return this.onboarding.report(service, product, id, body, requestId);
  }
}
