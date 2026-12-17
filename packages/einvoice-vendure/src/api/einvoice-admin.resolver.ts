import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import { Allow, Ctx, Permission, RequestContext, Transaction } from "@vendure/core";
import { EinvoiceDryRunService } from "../dry-run.service.js";
import { EinvoiceService } from "../einvoice.service.js";
import { EinvoiceDocument } from "../entities/einvoice-document.entity.js";
import { EinvoiceRefusal } from "../entities/einvoice-refusal.entity.js";

export interface EinvoiceDocumentGql {
  readonly id: string | number;
  readonly orderId: string;
  readonly fulfillmentId: string | null;
  readonly refundId: string | null;
  readonly documentNumber: string;
  readonly type: string;
  readonly format: string;
  readonly profile: string;
  readonly noticeCode: string | null;
  readonly deliveryStatus: string | null;
  readonly deliveryTransmissionId: string | null;
  readonly deliveryError: string | null;
  readonly hasPdf: boolean;
  readonly createdAt: Date;
}

export interface EinvoiceRefusalGql {
  readonly id: string | number;
  readonly orderId: string;
  readonly fulfillmentId: string | null;
  readonly refundId: string | null;
  readonly code: string;
  readonly reason: string;
  readonly createdAt: Date;
}

export interface EinvoiceRetryResultGql {
  readonly success: boolean;
  readonly documentNumber: string | null;
  readonly errorCode: string | null;
  readonly message: string | null;
}

export interface EinvoiceDryRunResultGql {
  readonly schemaVersion: number;
  readonly reportJson: string;
  readonly orders: number;
  readonly fulfillments: number;
  readonly wouldIssue: number;
  readonly wouldIssueWithNotice: number;
  readonly wouldRefuse: number;
  readonly alreadyInvoiced: number;
}

export function toEinvoiceDocumentGql(doc: EinvoiceDocument): EinvoiceDocumentGql {
  return {
    id: doc.id,
    orderId: doc.orderId,
    fulfillmentId: doc.fulfillmentId,
    refundId: doc.refundId,
    documentNumber: doc.documentNumber,
    type: doc.type,
    format: doc.format,
    profile: doc.profile,
    noticeCode: doc.noticeCode,
    deliveryStatus: doc.deliveryStatus,
    deliveryTransmissionId: doc.deliveryTransmissionId,
    deliveryError: doc.deliveryError,
    hasPdf: doc.pdfStorageKey !== null,
    createdAt: doc.createdAt,
  };
}

export function toEinvoiceRefusalGql(refusal: EinvoiceRefusal): EinvoiceRefusalGql {
  return {
    id: refusal.id,
    orderId: refusal.orderId,
    fulfillmentId: refusal.fulfillmentId,
    refundId: refusal.refundId,
    code: refusal.code,
    reason: refusal.reason,
    createdAt: refusal.createdAt,
  };
}

@Resolver()
export class EinvoiceAdminResolver {
  constructor(
    private readonly einvoiceService: EinvoiceService,
    private readonly dryRunService: EinvoiceDryRunService,
  ) {}

  @Query()
  @Allow(Permission.ReadOrder)
  async einvoiceDocuments(
    @Ctx() ctx: RequestContext,
    @Args("orderId") orderId: string,
  ): Promise<EinvoiceDocumentGql[]> {
    const docs = await this.einvoiceService.getDocumentsForOrder(ctx, String(orderId));
    return docs.map(toEinvoiceDocumentGql);
  }

  @Query()
  @Allow(Permission.ReadOrder)
  async einvoiceRefusals(
    @Ctx() ctx: RequestContext,
    @Args("orderId") orderId: string,
  ): Promise<EinvoiceRefusalGql[]> {
    const refusals = await this.einvoiceService.getRefusalsForOrder(ctx, String(orderId));
    return refusals.map(toEinvoiceRefusalGql);
  }

  @Mutation()
  @Transaction()
  @Allow(Permission.UpdateOrder)
  async retryEinvoiceFulfillment(
    @Ctx() ctx: RequestContext,
    @Args("fulfillmentId") fulfillmentId: string,
  ): Promise<EinvoiceRetryResultGql> {
    const result = await this.einvoiceService.retryFulfillment(ctx, String(fulfillmentId));
    const issued = result.outcomes.find((o) => o.kind === "issued");
    if (issued !== undefined && issued.kind === "issued") {
      return {
        success: true,
        documentNumber: issued.documentNumber,
        errorCode: null,
        message: null,
      };
    }
    const blocked = result.outcomes.find((o) => o.kind === "blocked");
    if (blocked !== undefined && blocked.kind === "blocked") {
      return {
        success: false,
        documentNumber: null,
        errorCode: blocked.refusal.code,
        message: blocked.message,
      };
    }
    return {
      success: result.outcomes.some((o) => o.kind === "exists"),
      documentNumber: null,
      errorCode: null,
      message: null,
    };
  }

  @Mutation()
  @Transaction()
  @Allow(Permission.UpdateOrder)
  async retryEinvoiceRefund(
    @Ctx() ctx: RequestContext,
    @Args("refundId") refundId: string,
  ): Promise<EinvoiceRetryResultGql> {
    const outcome = await this.einvoiceService.retryRefund(ctx, String(refundId));
    if (outcome.kind === "issued") {
      return {
        success: true,
        documentNumber: outcome.documentNumber,
        errorCode: null,
        message: null,
      };
    }
    if (outcome.kind === "blocked") {
      return {
        success: false,
        documentNumber: null,
        errorCode: outcome.refusal.code,
        message: outcome.message,
      };
    }
    return {
      success: outcome.kind === "exists",
      documentNumber: null,
      errorCode: null,
      message: null,
    };
  }

  @Mutation()
  @Allow(Permission.ReadOrder)
  async runEinvoiceDryRun(
    @Ctx() ctx: RequestContext,
    @Args("fromDate") fromDate?: Date,
    @Args("toDate") toDate?: Date,
  ): Promise<EinvoiceDryRunResultGql> {
    const report = await this.dryRunService.runDryRun(ctx, {
      ...(fromDate === undefined ? {} : { fromDate }),
      ...(toDate === undefined ? {} : { toDate }),
    });
    return {
      schemaVersion: report.schemaVersion,
      reportJson: JSON.stringify(report),
      orders: report.scope.orders,
      fulfillments: report.scope.fulfillments,
      wouldIssue: report.summary.wouldIssue,
      wouldIssueWithNotice: report.summary.wouldIssueWithNotice,
      wouldRefuse: report.summary.wouldRefuse,
      alreadyInvoiced: report.scope.alreadyInvoiced,
    };
  }
}
