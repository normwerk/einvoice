import type { EInvoiceProfileName } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { Invoice } from "@normwerk/einvoice-model" with { "resolution-mode": "import" };
import { EventBus, Logger, RequestContext, TransactionalConnection } from "@vendure/core";
import { EinvoiceDocument } from "./entities/einvoice-document.entity.js";
import { errorCodeOf, errorForLog } from "./errors.js";
import {
  EinvoiceDeliveryRecordedEvent,
  type EinvoiceDeliveryStatus,
  type EinvoiceDocumentType,
} from "./events.js";
import type { EinvoiceVendurePluginOptions } from "./options.js";

export const PEPPOL_BIS_INVOICE_DOCTYPE_ID =
  "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";
export const PEPPOL_BIS_CREDIT_NOTE_DOCTYPE_ID =
  "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";

const LOG_CONTEXT = "EinvoiceVendurePlugin";

export async function serializeInvoiceForProfile(
  invoice: Invoice,
  profile: EInvoiceProfileName,
): Promise<{ readonly xml: string; readonly format: "ubl" | "cii" }> {
  if (profile === "PEPPOL_BIS") {
    const ubl = await import("@normwerk/einvoice-ubl");
    return {
      xml: ubl.serializeUbl(invoice, { profile: "peppol-bis-3.0" }).xml,
      format: "ubl",
    };
  }
  const cii = await import("@normwerk/einvoice-cii");
  return {
    xml: cii.serializeCii(invoice, {
      profile: profile === "XRECHNUNG" ? "xrechnung-3.0-cii" : "en16931-cii",
    }).xml,
    format: "cii",
  };
}

export interface DeliverPeppolParams {
  readonly ctx: RequestContext;
  readonly options: EinvoiceVendurePluginOptions;
  readonly connection: TransactionalConnection;
  readonly eventBus: EventBus;
  readonly document: EinvoiceDocument;
  readonly profile: EInvoiceProfileName;
  readonly documentKind: EinvoiceDocumentType;
  readonly documentNumber: string;
  readonly xml: string;
  readonly invoice: Invoice;
  readonly idempotencyKey: string;
}

export async function deliverPeppolIfEnabled({
  ctx,
  options,
  connection,
  eventBus,
  document,
  profile,
  documentKind,
  documentNumber,
  xml,
  invoice,
  idempotencyKey,
}: DeliverPeppolParams): Promise<void> {
  const delivery = options.delivery;
  if (delivery?.enabled !== true || delivery.provider === undefined) {
    return;
  }
  if (profile !== "PEPPOL_BIS") {
    return;
  }
  const recipientAddress = invoice.buyer.electronicAddress;
  const recipientScheme = invoice.buyer.electronicAddressScheme;
  if (!recipientAddress || !recipientScheme || recipientScheme === "EM") {
    return;
  }
  const senderAddress = invoice.seller.electronicAddress;
  const senderScheme = invoice.seller.electronicAddressScheme;
  if (!senderAddress || !senderScheme) {
    return;
  }

  const provider = delivery.provider;
  const doctypeId =
    documentKind === "credit-note"
      ? PEPPOL_BIS_CREDIT_NOTE_DOCTYPE_ID
      : PEPPOL_BIS_INVOICE_DOCTYPE_ID;
  const repo = connection.getRepository(ctx, EinvoiceDocument);

  try {
    const receipt = await provider.send({
      ublXml: xml,
      sender: { scheme: senderScheme, id: senderAddress },
      recipient: { scheme: recipientScheme, id: recipientAddress },
      documentKind,
      documentNumber,
      doctypeId,
      idempotencyKey,
    });
    const transmissionId = receipt.transmissionId === "" ? null : receipt.transmissionId;
    await repo.update(document.id, {
      deliveryStatus: receipt.status,
      deliveryTransmissionId: transmissionId,
      deliveryError: null,
    });
    document.deliveryStatus = receipt.status;
    document.deliveryTransmissionId = transmissionId;
    document.deliveryError = null;

    Logger.info(
      `order ${document.orderId}: ${documentKind} ${documentNumber} Peppol delivery ` +
        `${receipt.status} via ${provider.name}` +
        (transmissionId === null ? "" : ` (${transmissionId})`),
      LOG_CONTEXT,
    );
    await eventBus.publish(
      new EinvoiceDeliveryRecordedEvent(
        ctx,
        String(document.id),
        document.orderId,
        documentKind,
        documentNumber,
        provider.name,
        receipt.status as EinvoiceDeliveryStatus,
        transmissionId ?? undefined,
      ),
    );
  } catch (error) {
    const { code, docsUrl } = errorCodeOf(error);
    const message =
      code !== "INTERNAL_ERROR" && error instanceof Error ? error.message : errorForLog(error);
    const errorPayload = JSON.stringify({ code, message, docsUrl, provider: provider.name });
    await repo.update(document.id, {
      deliveryStatus: "failed",
      deliveryTransmissionId: null,
      deliveryError: errorPayload,
    });
    document.deliveryStatus = "failed";
    document.deliveryTransmissionId = null;
    document.deliveryError = errorPayload;

    Logger.warn(
      `order ${document.orderId}: ${documentKind} ${documentNumber} Peppol delivery failed via ${provider.name} — ${errorForLog(error)}`,
      LOG_CONTEXT,
    );
    await eventBus.publish(
      new EinvoiceDeliveryRecordedEvent(
        ctx,
        String(document.id),
        document.orderId,
        documentKind,
        documentNumber,
        provider.name,
        "failed",
        undefined,
        code,
      ),
    );
  }
}
