import { RequestContext, VendureEvent } from "@vendure/core";

export type EinvoiceDocumentType = "invoice" | "credit-note";
export type EinvoiceDeliveryStatus = "pending" | "delivered" | "failed" | "not-on-peppol";

export const EINVOICE_EVENTS = {
  DOCUMENT_ISSUED: "einvoice.document_issued",
  ISSUANCE_BLOCKED: "einvoice.issuance_blocked",
  DOCUMENT_DELIVERY_RECORDED: "einvoice.document_delivery_recorded",
} as const;

export class EinvoiceDocumentIssuedEvent extends VendureEvent {
  constructor(
    public readonly ctx: RequestContext,
    public readonly documentId: string,
    public readonly orderId: string,
    public readonly type: EinvoiceDocumentType,
    public readonly documentNumber: string,
    public readonly fulfillmentId?: string,
    public readonly refundId?: string,
    public readonly noticeCode?: string,
  ) {
    super();
  }
}

export class EinvoiceIssuanceBlockedEvent extends VendureEvent {
  constructor(
    public readonly ctx: RequestContext,
    public readonly refusalId: string,
    public readonly orderId: string,
    public readonly type: EinvoiceDocumentType,
    public readonly code: string,
    public readonly fulfillmentId?: string,
    public readonly refundId?: string,
  ) {
    super();
  }
}

export class EinvoiceDeliveryRecordedEvent extends VendureEvent {
  constructor(
    public readonly ctx: RequestContext,
    public readonly documentId: string,
    public readonly orderId: string,
    public readonly type: EinvoiceDocumentType,
    public readonly documentNumber: string,
    public readonly provider: string,
    public readonly status: EinvoiceDeliveryStatus,
    public readonly transmissionId?: string,
    public readonly errorCode?: string,
  ) {
    super();
  }
}
