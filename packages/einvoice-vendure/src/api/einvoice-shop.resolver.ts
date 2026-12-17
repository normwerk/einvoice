import { Args, Query, Resolver } from "@nestjs/graphql";
import {
  Allow,
  ConfigService,
  Ctx,
  ForbiddenError,
  idsAreEqual,
  OrderService,
  Permission,
  RequestContext,
} from "@vendure/core";
import { EinvoiceService } from "../einvoice.service.js";
import { toEinvoiceDocumentGql, type EinvoiceDocumentGql } from "./einvoice-admin.resolver.js";

@Resolver()
export class EinvoiceShopResolver {
  constructor(
    private readonly orderService: OrderService,
    private readonly configService: ConfigService,
    private readonly einvoiceService: EinvoiceService,
  ) {}

  @Query()
  @Allow(Permission.Owner)
  async orderEinvoiceDocuments(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
  ): Promise<EinvoiceDocumentGql[]> {
    const order = await this.orderService.findOneByCode(ctx, orderCode, [
      "customer",
      "customer.user",
    ]);
    if (order === undefined) {
      throw new ForbiddenError();
    }
    const isOwner =
      ctx.activeUserId !== undefined &&
      ctx.activeUserId !== null &&
      order.customer?.user !== undefined &&
      order.customer.user !== null &&
      idsAreEqual(ctx.activeUserId, order.customer.user.id);
    const canAccess =
      isOwner ||
      (await this.configService.orderOptions.orderByCodeAccessStrategy.canAccessOrder(ctx, order));

    if (!canAccess) {
      throw new ForbiddenError();
    }
    const docs = await this.einvoiceService.getDocumentsForOrder(ctx, String(order.id));
    return docs.map(toEinvoiceDocumentGql);
  }
}
