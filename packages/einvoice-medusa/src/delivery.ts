/**
 * T-100/T-101: optional Peppol Access Point delivery after an invoice or credit note has been persisted.
 *
 * Delivery is strictly opt-in (disabled by default): it runs only when `options.delivery?.enabled === true`
 * and `options.delivery?.provider` is configured, the document uses the `PEPPOL_BIS` UBL profile, and the
 * recipient carries a non-email Peppol EAS identifier (`electronicAddressScheme !== "EM"`).
 *
 * The document is always persisted first. A `DeliveryError` (or unexpected provider error) records
 * `delivery_status = "failed"` and `delivery_error` on the existing row without deleting or rolling back
 * the stored invoice. When the recipient is not registered on Peppol (`status === "not-on-peppol"`), nothing
 * is sent and there is no email fallback.
 */
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework";
import type { EInvoiceProfileName } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { Invoice } from "@normwerk/einvoice-model" with { "resolution-mode": "import" };
import { errorCodeOf, errorForLog } from "./errors.js";
import { emitDocumentDeliveryRecorded } from "./events.js";
import type EinvoiceModuleService from "./modules/einvoice/service.js";
import type { EinvoiceDocumentRecord } from "./modules/einvoice/service.js";

export const PEPPOL_BIS_INVOICE_DOCTYPE_ID =
  "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";
export const PEPPOL_BIS_CREDIT_NOTE_DOCTYPE_ID =
  "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";

export interface DeliverPeppolParams {
  readonly container: MedusaContainer;
  readonly einvoiceService: EinvoiceModuleService;
  readonly document: EinvoiceDocumentRecord;
  readonly profile: EInvoiceProfileName;
  readonly documentKind: "invoice" | "credit-note";
  readonly documentNumber: string;
  readonly xml: string;
  readonly invoice: Invoice;
  readonly idempotencyKey: string;
}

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

export async function deliverPeppolIfEnabled({
  container,
  einvoiceService,
  document,
  profile,
  documentKind,
  documentNumber,
  xml,
  invoice,
  idempotencyKey,
}: DeliverPeppolParams): Promise<void> {
  const delivery = einvoiceService.options.delivery;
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
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const doctypeId =
    documentKind === "credit-note"
      ? PEPPOL_BIS_CREDIT_NOTE_DOCTYPE_ID
      : PEPPOL_BIS_INVOICE_DOCTYPE_ID;

  try {
    const receipt = await provider.send({
      ublXml: xml,
      sender: { scheme: senderScheme, id: senderAddress },
      recipient: { scheme: recipientScheme, id: recipientAddress },
      documentKind,
      documentNumber,
      doctypeId,
      idempotencyKey: `${documentKind}:${idempotencyKey}`,
    });
    const transmissionId = receipt.transmissionId === "" ? null : receipt.transmissionId;
    await einvoiceService.setDeliveryStatus(document.id, {
      status: receipt.status,
      transmissionId,
      provider: provider.name,
      error: null,
    });
    (logger as { info?: (message: string) => void }).info?.(
      `einvoice: order ${document.order_id}: ${documentKind} ${documentNumber} Peppol delivery ` +
        `${receipt.status} via ${provider.name}` +
        (transmissionId === null ? "" : ` (${transmissionId})`),
    );
    await emitDocumentDeliveryRecorded(container, {
      id: document.id,
      order_id: document.order_id,
      type: document.type,
      document_number: documentNumber,
      provider: provider.name,
      status: receipt.status,
      ...(transmissionId === null ? {} : { transmission_id: transmissionId }),
    });
  } catch (error) {
    const { code, docsUrl } = errorCodeOf(error);
    const message =
      code !== "INTERNAL_ERROR" && error instanceof Error ? error.message : errorForLog(error);
    await einvoiceService.setDeliveryStatus(document.id, {
      status: "failed",
      transmissionId: null,
      provider: provider.name,
      error: { code, message, docsUrl },
    });
    logger.warn(
      `einvoice: order ${document.order_id}: ${documentKind} ${documentNumber} Peppol delivery ` +
        `failed via ${provider.name} — ${errorForLog(error)}`,
    );
    await emitDocumentDeliveryRecorded(container, {
      id: document.id,
      order_id: document.order_id,
      type: document.type,
      document_number: documentNumber,
      provider: provider.name,
      status: "failed",
      error_code: code,
    });
  }
}
