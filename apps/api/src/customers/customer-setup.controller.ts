import { Body, Controller, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';

import { CurrentOperator, ForOperators, RequestId, RequirePermission } from '../auth/decorators';
import { ControlPermission } from '../auth/permissions';
import type { OperatorPrincipal } from '../auth/principal';
import { uuidParam } from '../core/http';
import { ZodPipe } from '../core/validation';
import { name, organisation, slug } from '../onboarding/onboarding.controller';
import { CustomerSetupService } from './customer-setup.service';

const customer = z
  .object({
    name: name(200),
    legalName: name(300).optional(),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2')
      .optional(),
    contactEmail: z.string().email().max(320).optional(),
  })
  .strict();

const plan = z
  .object({ planVersionId: z.string().uuid(), start: z.enum(['TRIAL', 'ACTIVE']) })
  .strict();

const app = z.discriminatedUnion('product', [
  z
    .object({
      product: z.literal('docs'),
      sightingId: z.string().uuid(),
      displayName: name(200).optional(),
      plan: plan.optional(),
    })
    .strict(),
  z
    .object({
      product: z.literal('work'),
      sightingId: z.string().uuid(),
      displayName: name(200).optional(),
      plan: plan.optional(),
    })
    .strict(),
  z
    .object({
      product: z.literal('school'),
      deploymentId: z.string().uuid().optional(),
      tenant: z.object({ slug, name: name(200) }).strict(),
      organisation: organisation.optional(),
      existingOrganisation: z.boolean().optional(),
      administrator: z
        .object({
          email: z.string().trim().email().max(254),
          firstName: name(100).optional(),
          lastName: name(100).optional(),
        })
        .strict(),
      plan: plan.optional(),
    })
    .strict(),
]);

const apps = z.array(app).max(3);
const setupBody = z.object({ customer, apps }).strict();
const addBody = z.object({ apps: apps.min(1) }).strict();

type AppBody = z.infer<typeof app>;
const toApp = (a: AppBody) =>
  a.product === 'school'
    ? {
        product: a.product,
        deploymentId: a.deploymentId,
        slug: a.tenant.slug,
        name: a.tenant.name,
        organisation: a.organisation,
        existingOrganisation: a.existingOrganisation,
        administrator: a.administrator,
        plan: a.plan,
      }
    : a;

/**
 * The guided flow: a customer and its apps in one call (`CustomerSetupService`). As much permission
 * as the steps it combines: customers, and subscriptions.
 */
@Controller({ path: 'admin/customers' })
@ForOperators()
export class CustomerSetupController {
  constructor(@Inject(CustomerSetupService) private readonly setup: CustomerSetupService) {}

  @Post('setup')
  @RequirePermission(ControlPermission.CUSTOMERS_WRITE, ControlPermission.SUBSCRIPTIONS_WRITE)
  setUp(
    @CurrentOperator() operator: OperatorPrincipal,
    @Body(new ZodPipe(setupBody)) body: z.infer<typeof setupBody>,
    @RequestId() requestId?: string,
  ) {
    return this.setup.setUp(operator, body.customer, body.apps.map(toApp), requestId);
  }

  @Post(':id/apps')
  @RequirePermission(ControlPermission.CUSTOMERS_WRITE, ControlPermission.SUBSCRIPTIONS_WRITE)
  add(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(addBody)) body: z.infer<typeof addBody>,
    @RequestId() requestId?: string,
  ) {
    return this.setup.add(operator, id, body.apps.map(toApp), requestId);
  }
}
