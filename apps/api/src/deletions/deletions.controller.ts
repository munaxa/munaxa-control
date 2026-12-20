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
import { expectedVersion, pageSchema, reasonSchema, uuidParam } from '../core/http';
import { productSchema } from '../core/products';
import { ZodPipe } from '../core/validation';
import { DeletionsService, ORGANISATION_RESULTS } from './deletions.service';

const listQuery = pageSchema.extend({
  status: z.enum(['SCHEDULED', 'STOPPED', 'DELETING', 'DONE']).optional(),
  customerId: z.string().uuid().optional(),
});
const holdBody = z.object({ reason: reasonSchema, expectedVersion }).strict();
const versionBody = z.object({ expectedVersion }).strict();
const toldBody = z.object({ how: reasonSchema, expectedVersion }).strict();
const reportBody = z.discriminatedUnion('outcome', [
  z
    .object({ outcome: z.literal('done'), organisation: z.enum(ORGANISATION_RESULTS).optional() })
    .strict(),
  z.object({ outcome: z.literal('failed'), reason: z.string().trim().min(1).max(500) }).strict(),
]);

/** Operators: what is scheduled, and the two decisions a person makes about it. */
@Controller({ path: 'admin/deletions' })
@ForOperators()
export class DeletionsAdminController {
  constructor(@Inject(DeletionsService) private readonly deletions: DeletionsService) {}

  @Get()
  @RequirePermission(ControlPermission.CUSTOMERS_READ)
  async list(@Query(new ZodPipe(listQuery)) query: z.infer<typeof listQuery>) {
    const { items, total } = await this.deletions.list(query);
    return { items, total, limit: query.limit, offset: query.offset };
  }

  /** Keep the data past its date: the law requires it, or a legal claim is open. */
  @Post(':id/hold')
  @RequirePermission(ControlPermission.SUBSCRIPTIONS_WRITE)
  hold(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(holdBody)) body: z.infer<typeof holdBody>,
    @RequestId() requestId?: string,
  ) {
    return this.deletions.hold(operator, id, body.reason, body.expectedVersion, requestId);
  }

  @Post(':id/release')
  @RequirePermission(ControlPermission.SUBSCRIPTIONS_WRITE)
  release(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(versionBody)) body: z.infer<typeof versionBody>,
    @RequestId() requestId?: string,
  ) {
    return this.deletions.release(operator, id, body.expectedVersion, requestId);
  }

  /** The customer asked in writing for its data to be deleted before the 90 days end. */
  @Post(':id/delete-now')
  @RequirePermission(ControlPermission.SUBSCRIPTIONS_WRITE, ControlPermission.CUSTOMERS_WRITE)
  deleteNow(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(holdBody)) body: z.infer<typeof holdBody>,
    @RequestId() requestId?: string,
  ) {
    return this.deletions.deleteNow(operator, id, body.reason, body.expectedVersion, requestId);
  }

  /** Puts back the date a delete-now replaced, while its 48 hours run. */
  @Post(':id/undo-delete-now')
  @RequirePermission(ControlPermission.SUBSCRIPTIONS_WRITE)
  undoDeleteNow(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(versionBody)) body: z.infer<typeof versionBody>,
    @RequestId() requestId?: string,
  ) {
    return this.deletions.undoDeleteNow(operator, id, body.expectedVersion, requestId);
  }

  /** The customer was told another way (no email, or it failed): nothing is deleted before this. */
  @Post(':id/told')
  @RequirePermission(ControlPermission.SUBSCRIPTIONS_WRITE)
  told(
    @CurrentOperator() operator: OperatorPrincipal,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(toldBody)) body: z.infer<typeof toldBody>,
    @RequestId() requestId?: string,
  ) {
    return this.deletions.markTold(operator, id, body.how, body.expectedVersion, requestId);
  }
}

/** The deployment's side, with its own service credential: what to delete, and that it did. */
@Controller({ path: 'products/:product/deletions' })
@ForServices()
export class DeletionsProductsController {
  constructor(@Inject(DeletionsService) private readonly deletions: DeletionsService) {}

  @Get()
  async pending(
    @CurrentService() service: ServicePrincipal,
    @Param('product', new ZodPipe(productSchema)) product: string,
  ) {
    return { items: await this.deletions.pendingFor(service, product) };
  }

  @Post(':id')
  report(
    @CurrentService() service: ServicePrincipal,
    @Param('product', new ZodPipe(productSchema)) product: string,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(reportBody)) body: z.infer<typeof reportBody>,
    @RequestId() requestId?: string,
  ) {
    return this.deletions.report(service, product, id, body, requestId);
  }
}
