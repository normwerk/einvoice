/**
 * P-63: issuing the invoice for one fulfillment — the `order.fulfillment_created` subscriber
 * (`subscribers/invoice-on-fulfillment-created.ts`) and the admin retry route both call
 * `issueInvoiceForFulfillment`. Lives outside `src/subscribers/` on purpose: Medusa loads every file there
 * as a subscriber. Before the document number is taken, the invoice is checked against what Medusa charged
 * (`reconcileWithCharged`, `mapping/charged-reconciliation.ts`): a block records a refusal instead of a
 * document and takes no number; a notice is stored on the document. Both go to the log at warn level with
 * codes and amounts only. P-66: so does every other refusal before the number — `buildInvoice`'s, the
 * mapping's, a failed VAT-ID check (`refusals.ts`): recorded, shown in the admin and retried from there,
 * instead of thrown into a log nobody reads.
 *
 * P-67 (M-045): the invoice covers the fulfillment's own lines and units (`mapping/shipment.ts`), dated the
 * day it shipped (BT-72); the order's shipping goes on the first invoice still standing, and a line's
 * discount is shared out so the invoices of a line add up to it. P-69: the check against what Medusa
 * charged compares with that fulfillment's share (`chargedForShipment`). An order paid in full before it
 * shipped gets invoices that state it (BT-113 = total, nothing due).
 *
 * T-071: `order.fulfillment_created` → e-invoice XML. Event name/payload shape verified for real against
 * `@medusajs/utils@2.19.0`'s own compiled `OrderWorkflowEvents.FULFILLMENT_CREATED` (T-070,
 * `docs/domain-glossary.md`) — `{ order_id, fulfillment_id, no_notification }`, matching plan-v0.1's own
 * expectation.
 *
 * `@normwerk/einvoice-commerce`/`@normwerk/einvoice-cii`/`@normwerk/einvoice-pdfa` are loaded with a
 * dynamic `import()`, not a static one — all three are ESM-only packages and this plugin compiles to
 * CommonJS (T-070's verified finding); a static value import here would compile to a `require()` that
 * throws `ERR_REQUIRE_ESM` at runtime. This is the real, necessary fix for a CJS module needing an
 * ESM-only package's actual functions at runtime, not the type-only `resolution-mode` import attribute
 * T-070 used (that only ever affects how TypeScript resolves *types*, never how Node resolves a value at
 * runtime).
 *
 * Idempotency: checked *before* any work — `einvoiceService.listEinvoiceDocuments` for this
 * `(type, idempotency_key)` short-circuits a redelivered event without allocating a fresh document number,
 * so a redelivery never burns one (a gap is lawful, a wasted number still confusing) in the realistic
 * redelivery case (Medusa's local event bus never retries by default — `docs/domain-glossary.md` — so a genuine
 * redelivery here means a manual replay/retry, which is sequential, not concurrent, with the original
 * delivery). `recordDocumentIfAbsent`'s own database-level `UNIQUE` guard (`service.ts`) is the backstop
 * for the narrower case this check alone can't cover: two literally concurrent deliveries of the same
 * event both passing this check before either has inserted — a real edge case worth naming rather than
 * silently assuming away, not one this plugin's local event bus can actually produce today.
 *
 * T-073: `einvoiceService.options.standalone?.basePdf` is called with the built `Invoice` once it has its
 * number, and its return value (or `undefined`, for pure XML) is embedded as PDF/A-3 (`embedInvoiceInPdfA3`,
 * `@normwerk/einvoice-pdfa`). P-68 (M-040): the mode that reused `@webbers/invoices-medusa`'s number and PDF
 * is gone — their PDF shows Medusa's totals, not the e-invoice's.
 *
 * T-074: the XML/PDF this subscriber produces are uploaded to the File Module (`storage.ts`,
 * `access: "private"`) instead of being stored inline — `recordDocumentIfAbsent` now takes file ids, not
 * content. Files are uploaded *before* the idempotency-guarding insert (there is no other order — the
 * insert needs the ids), so the true-concurrency edge case this file's own doc comment already names above
 * (two deliveries both passing the pre-check) now also orphans a just-uploaded file for whichever delivery
 * loses the insert, not just a wasted document number — `result.created === false` is the signal to clean
 * those up (`deleteEinvoiceFiles`), a real, small extension of an already-documented edge case rather than
 * a new one.
 *
 * T-211 (D-59): decision and side effects are two steps. `planInvoiceForFulfillment` decides — idempotency,
 * the mapping, the VAT-ID check, the check build, the check against what Medusa charged — and only reads:
 * no refusal recorded, no event, no number, no file, no log line, and the shop's `basePdf` is not called.
 * `issueInvoiceForFulfillment` runs the plan and then commits what it decided: a refusal recorded and
 * announced, or the number, the build, the PDF, the files, the document and its event. The audit command
 * runs the plan alone over past orders, with a VAT-ID verifier of its own (`IssuancePlanOverrides`).
 *
 * T-214 (P-81): and with its own register of the order's invoices — a dry run issues nothing, so without one
 * an order's second fulfillment would be planned as its first, the shipping on both invoices. The plan reads
 * the order's invoices through `InvoiceRecordSource`; the plugin's documents are the default one.
 */
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework";
import type {
  BuildInvoiceOptions,
  BuildResult,
  CommerceInvoiceInput,
  EInvoiceProfileName,
  VatIdVerifier,
} from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import { EINVOICE_MODULE } from "../modules/einvoice/index.js";
import type EinvoiceModuleService from "../modules/einvoice/service.js";
import type {
  EinvoiceDocumentRecord,
  EinvoiceRefusalRecord,
  InvoicedLine,
} from "../modules/einvoice/service.js";
import { ModuleNumberingStore } from "../modules/einvoice/numbering-store.js";
import { deleteEinvoiceFiles, storeEinvoiceFiles } from "../storage.js";
import { recordRefusalOfError, type RefusalTarget } from "../refusals.js";
import { invoicedLineValues } from "../mapping/credit-note.js";
import {
  issueDateInSellerTimeZone,
  mapOrderToCommerceInvoiceInput,
  ORDER_QUERY_FIELDS,
  orderPaidInFull,
  type MedusaOrderForInvoice,
  type ShipmentScope,
  UNALLOCATED_DOCUMENT_NUMBER,
} from "../mapping/order-to-commerce-invoice-input.js";
import {
  chargedForShipment,
  describeChargedReconciliation,
  reconcileWithCharged,
  type InvoiceBlock,
  type InvoiceNotice,
} from "../mapping/charged-reconciliation.js";
import { assertNoReplacementShipped, replacementLines } from "../mapping/replacement.js";
import { loadExchangesAndClaims } from "../order-replacements.js";
import {
  shipmentLines,
  type LineInvoicedBefore,
  type MedusaOrderChange,
} from "../mapping/shipment.js";
import { describePdfNotice, documentPdf, zugferdProfileOf } from "../pdf.js";
import { taxEvidenceToKeep } from "../mapping/tax-evidence.js";
import { PluginError, errorForLog } from "../errors.js";
import { emitDocumentIssued, emitIssuanceBlocked } from "../events.js";
import { deliverPeppolIfEnabled, serializeInvoiceForProfile } from "../delivery.js";

/** T-214: what a plan reads of an invoice the order already has — issued, or planned by the same dry run. */
export type InvoiceRecordForPlan = Pick<
  EinvoiceDocumentRecord,
  "idempotency_key" | "line_values" | "includes_shipping"
>;

/** T-214 (P-81): where a plan reads the invoices already issued. */
export interface InvoiceRecordSource {
  /** Whether the fulfillment has its invoice. */
  hasInvoice(fulfillmentId: string): Promise<boolean>;
  /** The order's invoices, cancelled fulfillments' included. */
  invoicesOfOrder(orderId: string): Promise<readonly InvoiceRecordForPlan[]>;
}

/** The invoices the plugin issued — the source every plan reads unless it is given another. */
export function issuedInvoices(einvoiceService: EinvoiceModuleService): InvoiceRecordSource {
  return {
    hasInvoice: async (fulfillmentId) =>
      (
        await einvoiceService.listEinvoiceDocuments({
          type: "invoice",
          idempotency_key: fulfillmentId,
        })
      ).length > 0,
    invoicesOfOrder: async (orderId) =>
      (await einvoiceService.listEinvoiceDocuments({
        type: "invoice",
        order_id: orderId,
      })) as unknown as EinvoiceDocumentRecord[],
  };
}

/**
 * P-67: the order's invoices still standing — those whose fulfillment was not cancelled (a cancelled
 * fulfillment's invoice is credited in full, and its units ship again in another one).
 */
export function standingInvoices<Invoice extends Pick<EinvoiceDocumentRecord, "idempotency_key">>(
  order: MedusaOrderForInvoice,
  invoices: readonly Invoice[],
): readonly Invoice[] {
  const canceled = new Set(
    (order.fulfillments ?? [])
      .filter(
        (fulfillment) => fulfillment.canceled_at !== null && fulfillment.canceled_at !== undefined,
      )
      .map((fulfillment) => fulfillment.id),
  );
  return invoices.filter((invoice) => !canceled.has(invoice.idempotency_key));
}

export interface IssueInvoiceRequest {
  readonly orderId: string;
  readonly fulfillmentId: string;
}

export type IssueInvoiceOutcome =
  /** A document for this fulfillment already exists — nothing was done. */
  | { readonly kind: "exists" }
  /** The order is gone — nothing to invoice. */
  | { readonly kind: "order-missing" }
  /** P-67: the fulfillment was cancelled before its invoice was issued — nothing to invoice. */
  | { readonly kind: "fulfillment-canceled" }
  | {
      readonly kind: "issued";
      readonly documentNumber: string;
      readonly notice: InvoiceNotice | null;
    }
  /** Not issued — the invoice disagrees with what Medusa charged, or was refused (P-66). No number was
   * taken; the refusal is recorded. */
  | { readonly kind: "blocked"; readonly refusal: EinvoiceRefusalRecord; readonly message: string };

/** T-211: what a plan can be given in place of the plugin's own options. */
export interface IssuancePlanOverrides {
  /** Checks the buyer's VAT-ID in place of the `vatIdVerifier` option — the audit command's caching one. */
  readonly vatIdVerifier?: VatIdVerifier;
  /** T-214: the order's invoices in place of the plugin's documents — a dry run's register. */
  readonly invoices?: InvoiceRecordSource;
}

/** T-211: an invoice that can be issued — everything decided, nothing written yet. */
export interface ReadyInvoicePlan extends PlannedBuild {
  readonly kind: "ready";
  readonly notice: InvoiceNotice | null;
}

/** The invoice a plan built without a number — a ready plan's, and a blocked one's (T-214). */
export interface PlannedBuild {
  readonly order: MedusaOrderForInvoice;
  readonly input: CommerceInvoiceInput;
  readonly profile: EInvoiceProfileName;
  readonly buildOptions: BuildInvoiceOptions;
  /** The invoice built with `UNALLOCATED_DOCUMENT_NUMBER`: every refusal has run, and the number changes no
   * amount. */
  readonly check: BuildResult;
  readonly shipment: ShipmentScope;
}

/** T-211: what issuing the invoice for a fulfillment would do. */
export type InvoicePlan =
  /** A document for this fulfillment already exists. */
  | { readonly kind: "exists" }
  /** The order is gone. */
  | { readonly kind: "order-missing" }
  /** P-67: the fulfillment was cancelled before its invoice was issued. */
  | { readonly kind: "fulfillment-canceled" }
  /** Refused before a number is taken (P-66): `error` is what the commit records. */
  | { readonly kind: "refused"; readonly error: unknown }
  /** The invoice disagrees with what Medusa charged (P-63). T-214: with the invoice built — a dry run reading an
   * order changed since its fulfillment registers it for the order's next invoices. */
  | ({ readonly kind: "blocked"; readonly block: InvoiceBlock } & PlannedBuild)
  | ReadyInvoicePlan;

/**
 * T-211: decides the invoice for one fulfillment. Reads the order and the plugin's documents and checks the
 * buyer's VAT-ID; records, announces, numbers, stores and logs nothing.
 */
export async function planInvoiceForFulfillment(
  container: MedusaContainer,
  { orderId, fulfillmentId }: IssueInvoiceRequest,
  overrides: IssuancePlanOverrides = {},
): Promise<InvoicePlan> {
  const einvoiceService = container.resolve<EinvoiceModuleService>(EINVOICE_MODULE);
  const invoices = overrides.invoices ?? issuedInvoices(einvoiceService);

  if (await invoices.hasInvoice(fulfillmentId)) {
    return { kind: "exists" };
  }

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: orders } = await query.graph({
    entity: "order",
    filters: { id: orderId },
    fields: ORDER_QUERY_FIELDS as unknown as string[],
  });
  const order = orders[0] as MedusaOrderForInvoice | undefined;
  if (order === undefined) {
    // The order is gone by the time this runs (async delivery) — nothing to invoice, and there's nothing
    // to retry into existing either.
    return { kind: "order-missing" };
  }

  const fulfillment = order.fulfillments?.find((candidate) => candidate.id === fulfillmentId);
  if (fulfillment?.canceled_at !== null && fulfillment?.canceled_at !== undefined) {
    return { kind: "fulfillment-canceled" };
  }

  const commerce = await import("@normwerk/einvoice-commerce");

  const now = () => einvoiceService.options.now?.() ?? new Date();
  const issueDate = issueDateInSellerTimeZone(einvoiceService.options.seller.countryCode, now());
  const vatIdVerifier = overrides.vatIdVerifier ?? einvoiceService.options.vatIdVerifier;

  // P-66: everything up to the check build can refuse the invoice — recorded by the commit, not thrown.
  const prepare = async () => {
    if (fulfillment === undefined) {
      throw new PluginError(
        "FULFILLMENT_MISSING",
        `Order ${order.id} has no fulfillment ${fulfillmentId} to invoice.`,
      );
    }
    // T-201: a replacement — an exchange's new item, a claim's replacement — is not invoiced.
    const { exchanges, claims } = await loadExchangesAndClaims(container, order.id);
    assertNoReplacementShipped(fulfillment, replacementLines(exchanges, claims));
    // P-67: what the order's other invoices already took — units, discount, and the shipping.
    const others = standingInvoices(order, await invoices.invoicesOfOrder(order.id));
    const invoicedBefore: LineInvoicedBefore[] = others.flatMap((invoice) =>
      (invoice.line_values ?? []).map((line) => ({
        itemId: line.itemId,
        quantity: line.quantity,
        allowance: line.allowance ?? "0.00",
      })),
    );
    // T-202: the units each line shipped, as the order recorded them with the fulfillment.
    const { data: changes } = await query.graph({
      entity: "order_change",
      filters: { order_id: order.id },
      fields: ["actions.action", "actions.reference_id", "actions.details"],
    });
    const shipment: ShipmentScope = {
      lines: shipmentLines(
        order.items,
        fulfillment,
        changes as unknown as MedusaOrderChange[],
        invoicedBefore,
      ),
      includesShipping: !others.some((invoice) => invoice.includes_shipping),
      deliveryDate: issueDateInSellerTimeZone(
        einvoiceService.options.seller.countryCode,
        fulfillment.created_at ? new Date(fulfillment.created_at) : now(),
      ),
    };
    const input = mapOrderToCommerceInvoiceInput(order, {
      seller: einvoiceService.options.seller,
      kind: "invoice",
      issueDate,
      payment: einvoiceService.options.payment,
      ossRegistered: einvoiceService.options.ossRegistered,
      shipment,
    });

    // P-54 / T-220: only a declared Leitweg-ID routes to XRechnung — never BT-10's free text.
    const profile = commerce.selectProfile({
      sellerCountry: input.seller.countryCode,
      buyerCountry: input.buyer.countryCode,
      leitwegId: input.references?.leitwegId,
      preferredProfile: einvoiceService.options.defaultProfile,
    });

    // T-079/P-12: VAT-ID verification is real I/O — it happens here, before buildInvoice, never inside it
    // (ADR-003). Only attempted when both a verifier is configured and the buyer actually has a VAT-ID to
    // check; omitting either keeps category K unreachable, same as today (service.ts's own doc comment).
    const vatIdEvidence =
      vatIdVerifier !== undefined && input.taxContext.buyerVatId !== undefined
        ? await vatIdVerifier.verify(input.taxContext.buyerVatId, now())
        : undefined;

    const buildOptions: BuildInvoiceOptions = {
      ...(vatIdEvidence === undefined ? {} : { vatIdEvidence }),
      ...(einvoiceService.options.defaultProfile !== undefined
        ? { preferredProfile: einvoiceService.options.defaultProfile }
        : {}),
    };
    // P-48: every refusal `buildInvoice` can raise — a missing fact, an undecidable category, a rate it
    // cannot invoice — happens here, before a document number is taken, so a refused order leaves no hole
    // in the series. The number is the only input the real build below adds.
    const check = commerce.buildInvoice(
      { ...input, document: { ...input.document, number: UNALLOCATED_DOCUMENT_NUMBER } },
      buildOptions,
    );
    return { input, profile, buildOptions, check, shipment };
  };
  let prepared: Awaited<ReturnType<typeof prepare>>;
  try {
    prepared = await prepare();
  } catch (error) {
    return { kind: "refused", error };
  }
  const { input, profile, buildOptions, check, shipment } = prepared;

  // P-63: the check against what Medusa charged runs on the check build's totals — the number does not
  // change them — so a blocked invoice takes no number either.
  const reconciliation = reconcileWithCharged(
    order,
    check.invoice,
    chargedForShipment(order, shipment),
  );
  if (reconciliation.outcome === "block") {
    return {
      kind: "blocked",
      block: reconciliation.block,
      order,
      input,
      profile,
      buildOptions,
      check,
      shipment,
    };
  }
  return {
    kind: "ready",
    order,
    input,
    profile,
    buildOptions,
    check,
    shipment,
    notice: reconciliation.outcome === "notice" ? reconciliation.notice : null,
  };
}

/** Issues the invoice for one fulfillment: `planInvoiceForFulfillment`, then what it decided is committed. */
export async function issueInvoiceForFulfillment(
  container: MedusaContainer,
  request: IssueInvoiceRequest,
): Promise<IssueInvoiceOutcome> {
  const plan = await planInvoiceForFulfillment(container, request);
  const einvoiceService = container.resolve<EinvoiceModuleService>(EINVOICE_MODULE);
  switch (plan.kind) {
    case "exists":
    case "order-missing":
      return plan;
    case "fulfillment-canceled":
      await einvoiceService.clearRefusal("invoice", request.fulfillmentId);
      return plan;
    case "refused": {
      const target: RefusalTarget = {
        type: "invoice",
        orderId: request.orderId,
        idempotencyKey: request.fulfillmentId,
      };
      return {
        kind: "blocked",
        ...(await recordRefusalOfError(container, einvoiceService, target, plan.error)),
      };
    }
    case "blocked":
      return recordBlock(container, einvoiceService, request, plan.block);
    case "ready":
      return issuePlannedInvoice(container, einvoiceService, request, plan);
  }
}

/** P-63: an invoice that disagrees with what Medusa charged — recorded as a refusal, logged, announced. */
async function recordBlock(
  container: MedusaContainer,
  einvoiceService: EinvoiceModuleService,
  { orderId, fulfillmentId }: IssueInvoiceRequest,
  block: InvoiceBlock,
): Promise<IssueInvoiceOutcome> {
  const message = describeChargedReconciliation(block);
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(
      `einvoice: order ${orderId}: invoice for fulfillment ${fulfillmentId} — ${message} ` +
        `[${block.code}]`,
    );
  const refusal = await einvoiceService.recordRefusal({
    type: "invoice",
    orderId,
    idempotencyKey: fulfillmentId,
    code: block.code,
    details: { ...block },
  });
  // P-71: the shop's own code hears of it.
  await emitIssuanceBlocked(container, {
    refusal_id: refusal.id,
    order_id: orderId,
    type: "invoice",
    code: refusal.code,
  });
  return { kind: "blocked", refusal, message };
}

/** T-211: the commit of a ready plan — the number, then the invoice that carries it. */
async function issuePlannedInvoice(
  container: MedusaContainer,
  einvoiceService: EinvoiceModuleService,
  request: IssueInvoiceRequest,
  plan: ReadyInvoicePlan,
): Promise<IssueInvoiceOutcome> {
  const commerce = await import("@normwerk/einvoice-commerce");
  const numberer = new commerce.SequentialNumberer(new ModuleNumberingStore(einvoiceService));
  const documentNumber = await numberer.next({
    kind: "invoice",
    issueDate: plan.input.document.issueDate,
  });
  // A number taken is spent whatever follows: the log names one no invoice carries, so the gap it leaves in
  // the series can be explained. The error itself goes on to Medusa, which logs it, or to the admin's retry.
  try {
    return await issueNumberedInvoice(container, einvoiceService, request, plan, documentNumber);
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(
        `einvoice: order ${plan.order.id}: invoice ${documentNumber} was numbered but not issued — ` +
          errorForLog(error),
      );
    throw error;
  }
}

/**
 * T-214: the invoice a ready plan is issued as — with its number, and stating it paid when the order was paid
 * in full before it shipped (P-67). The commit builds it with the number it takes, a dry run with
 * `UNALLOCATED_DOCUMENT_NUMBER`: the same XML but for the number.
 */
export async function buildPlannedInvoice(
  { order, input, buildOptions, check }: PlannedBuild,
  documentNumber: string,
): Promise<BuildResult> {
  const commerce = await import("@normwerk/einvoice-commerce");
  const paidAmount = orderPaidInFull(order) ? check.invoice.totals.totalAmountWithVat : undefined;
  return commerce.buildInvoice(
    { ...input, paidAmount, document: { ...input.document, number: documentNumber } },
    buildOptions,
  );
}

/** The CII profile `serializeCii` writes for a document profile. */
export function ciiProfileOf(profile: EInvoiceProfileName): "xrechnung-3.0-cii" | "en16931-cii" {
  return profile === "XRECHNUNG" ? "xrechnung-3.0-cii" : "en16931-cii";
}

/**
 * P-65: what each order line was invoiced at — a later return is credited at that; P-67: and its share of the
 * line's discount. T-201: and the unit price Medusa had for it, which a later order edit is compared with.
 * Stored with the invoice; a dry run keeps it in its register for the order's next invoice.
 */
export function plannedLineValues(
  { order, shipment }: Pick<ReadyInvoicePlan, "order" | "shipment">,
  built: BuildResult,
): readonly InvoicedLine[] {
  return invoicedLineValues(
    shipment.lines.map((line) => {
      const price = order.items.find((item) => item.id === line.itemId)?.unit_price;
      return price === undefined || price === null
        ? line
        : { ...line, unitPrice: Number(price).toFixed(4) };
    }),
    built.invoice.lines,
  );
}

/** The invoice for a number taken: the real build, the PDF, the files, the document, the event. */
async function issueNumberedInvoice(
  container: MedusaContainer,
  einvoiceService: EinvoiceModuleService,
  { fulfillmentId }: IssueInvoiceRequest,
  plan: ReadyInvoicePlan,
  documentNumber: string,
): Promise<IssueInvoiceOutcome> {
  const { order, profile, shipment, notice } = plan;
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);

  const buildResult = await buildPlannedInvoice(plan, documentNumber);

  // P-39: `buildInvoice` reports what it could not map or had to assume (`BuildResult.warnings`); it goes
  // to the log at warn level, as does a notice (P-63) — codes, messages and amounts only, never the invoice
  // payload or the buyer's details (AGENTS.md §5.2).
  for (const warning of buildResult.warnings) {
    logger.warn(`einvoice: order ${order.id}: ${warning.message} [${warning.code}]`);
  }
  if (notice !== null) {
    logger.warn(
      `einvoice: order ${order.id}: invoice ${documentNumber} issued with a notice — ` +
        `${describeChargedReconciliation(notice)} [${notice.code}]`,
    );
  }

  const { xml, format } = await serializeInvoiceForProfile(buildResult.invoice, profile);

  // T-073 / T-033: ZUGFeRD PDF/A-3 embeds CII XML only; Peppol BIS UBL documents are XML-only.
  let finalPdfBytes: Uint8Array | undefined;
  let pdfNotice: Awaited<ReturnType<typeof documentPdf>>["pdfNotice"] = null;
  if (format === "cii") {
    const basePdfBytes = await einvoiceService.options.standalone?.basePdf?.(buildResult.invoice);
    const pdfResult = await documentPdf(basePdfBytes, xml, {
      profile: zugferdProfileOf(profile),
      title: documentNumber,
    });
    finalPdfBytes = pdfResult.pdfBytes;
    pdfNotice = pdfResult.pdfNotice;
    if (pdfNotice !== null) {
      logger.warn(
        `einvoice: order ${order.id}: invoice ${documentNumber} — ${describePdfNotice(pdfNotice)} ` +
          `[${pdfNotice.code}]`,
      );
    }
  }

  const stored = await storeEinvoiceFiles(container, {
    filenamePrefix: documentNumber,
    xml,
    pdfBytes: finalPdfBytes,
  });

  const result = await einvoiceService.recordDocumentIfAbsent({
    type: "invoice",
    orderId: order.id,
    idempotencyKey: fulfillmentId,
    documentNumber,
    xmlFileId: stored.xmlFileId,
    pdfFileId: stored.pdfFileId,
    pdfNotice,
    notice,
    lineValues: plannedLineValues(plan, buildResult),
    includesShipping: shipment.includesShipping,
    // T-192: the VIES answer a K invoice rests on, and the rule it followed.
    ...taxEvidenceToKeep(buildResult),
  });

  if (!result.created) {
    // Lost a true-concurrency race against another delivery of this same event — see this file's own doc
    // comment. The files just uploaded above are for a document nobody will ever read; clean them up.
    await deleteEinvoiceFiles(
      container,
      stored.pdfFileId === null ? [stored.xmlFileId] : [stored.xmlFileId, stored.pdfFileId],
    );
    logger.warn(
      `einvoice: order ${order.id}: invoice ${documentNumber} was numbered but not issued — a concurrent ` +
        "run issued this fulfillment's invoice",
    );
    return { kind: "exists" };
  }
  await einvoiceService.clearRefusal("invoice", fulfillmentId);
  // P-71: after the document is written — a redelivery that found it already issued returned above.
  await emitDocumentIssued(container, {
    id: result.document.id,
    order_id: order.id,
    type: "invoice",
    document_number: documentNumber,
    fulfillment_id: fulfillmentId,
    ...(notice === null ? {} : { notice_code: notice.code }),
  });
  await deliverPeppolIfEnabled({
    container,
    einvoiceService,
    document: result.document,
    profile,
    documentKind: "invoice",
    documentNumber,
    xml,
    invoice: buildResult.invoice,
    idempotencyKey: fulfillmentId,
  });
  return { kind: "issued", documentNumber, notice };
}
