import { Inject, Injectable } from "@nestjs/common";
import type {
  BuildInvoiceOptions,
  BuildResult,
  CommerceInvoiceInput,
  EInvoiceProfileName,
  TaxDecision,
  VatIdEvidence,
  VatIdVerifier,
} from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { Amount, IsoDate } from "@normwerk/einvoice-model" with {
  "resolution-mode": "import",
};
import {
  ConfigService,
  EventBus,
  Fulfillment,
  Logger,
  Order,
  Refund,
  RequestContext,
  TransactionalConnection,
} from "@vendure/core";
import { deliverPeppolIfEnabled, serializeInvoiceForProfile } from "./delivery.js";
import { EinvoiceDocument } from "./entities/einvoice-document.entity.js";
import { EinvoiceRefusal } from "./entities/einvoice-refusal.entity.js";
import { errorCodeOf, errorForLog, PluginError } from "./errors.js";
import { EinvoiceDocumentIssuedEvent, EinvoiceIssuanceBlockedEvent } from "./events.js";
import { toDbIdString } from "./id-utils.js";
import {
  decideCreditScope,
  extractDeliveryDateFromXml,
  extractGrandTotalFromXml,
  extractGrossByRateFromXml,
  extractIssueDateFromXml,
  invoicedLineValues,
  rateKey,
  refundLinesToCredit,
  toPartialCreditNoteInput,
  type InvoicedLineValue,
  type PartialCreditNoteLine,
  type VendureRefundLineLike,
} from "./mapping/credit-note.js";
import {
  buildShipmentScope,
  chargedForShipment,
  issueDateInSellerTimeZone,
  mapOrderToCommerceInvoiceInput,
  minorToAmount,
  orderPaidInFull,
  UNALLOCATED_DOCUMENT_NUMBER,
  type LineInvoicedBefore,
  type ShipmentScope,
  type VendureFulfillmentLike,
  type VendureOrderLike,
} from "./mapping/order-to-commerce-input.js";
import {
  describeChargedReconciliation,
  reconcileWithCharged,
  type InvoiceBlock,
  type InvoiceNotice,
} from "./mapping/reconciliation.js";
import { EinvoiceNumberingStore } from "./numbering-store.js";
import {
  assertValidOptions,
  EINVOICE_PLUGIN_OPTIONS,
  type EinvoiceVendurePluginOptions,
} from "./options.js";
import { describePdfNotice, documentPdf, zugferdProfileOf } from "./pdf.js";
import {
  buildArtifactStorageKey,
  LocalEinvoiceStorageStrategy,
  type EinvoiceStorageStrategy,
} from "./storage.js";

const LOG_CONTEXT = "EinvoiceVendurePlugin";

const ORDER_RELATIONS = [
  "customer",
  "customer.user",
  "lines",
  "lines.productVariant",
  "lines.productVariant.translations",
  "lines.taxCategory",
  "lines.shippingLine",
  "shippingLines",
  "shippingLines.shippingMethod",
  "payments",
  "payments.refunds",
  "fulfillments",
  "fulfillments.lines",
  "channels",
];

export interface InvoiceRecordForPlan {
  readonly idempotencyKey: string;
  readonly invoicedLines: readonly InvoicedLineValue[];
  readonly includesShipping: boolean;
}

export interface InvoiceRecordSource {
  hasInvoice(idempotencyKey: string): Promise<boolean>;
  invoicesOfOrder(orderId: string): Promise<readonly InvoiceRecordForPlan[]>;
}

export interface IssuancePlanOverrides {
  readonly vatIdVerifier?: VatIdVerifier;
  readonly invoices?: InvoiceRecordSource;
}

export interface IssueInvoiceRequest {
  readonly orderId: string;
  readonly fulfillmentId: string;
}

export interface IssueCreditNoteRequest {
  readonly orderId: string;
  readonly refundId: string;
}

export interface PlannedBuild {
  readonly order: VendureOrderLike;
  readonly input: CommerceInvoiceInput;
  readonly profile: EInvoiceProfileName;
  readonly buildOptions: BuildInvoiceOptions;
  readonly check: BuildResult;
  readonly shipment: ShipmentScope;
}

export interface ReadyInvoicePlan extends PlannedBuild {
  readonly kind: "ready";
  readonly notice: InvoiceNotice | null;
}

export type InvoicePlan =
  | { readonly kind: "exists" }
  | { readonly kind: "order-missing" }
  | { readonly kind: "fulfillment-canceled" }
  | { readonly kind: "refused"; readonly error: unknown }
  | ({ readonly kind: "blocked"; readonly block: InvoiceBlock } & PlannedBuild)
  | ReadyInvoicePlan;

export type IssueInvoiceOutcome =
  | { readonly kind: "exists" }
  | { readonly kind: "order-missing" }
  | { readonly kind: "fulfillment-canceled" }
  | {
      readonly kind: "issued";
      readonly documentId: string;
      readonly documentNumber: string;
      readonly notice: InvoiceNotice | null;
    }
  | { readonly kind: "blocked"; readonly refusal: EinvoiceRefusal; readonly message: string };

export type CreditNotePlan =
  | { readonly kind: "exists" }
  | { readonly kind: "order-missing" }
  | { readonly kind: "refund-missing" }
  | { readonly kind: "nothing-to-credit" }
  | { readonly kind: "refused"; readonly error: unknown }
  | {
      readonly kind: "ready";
      readonly order: VendureOrderLike;
      readonly correctedInvoiceId: string;
      readonly input: CommerceInvoiceInput;
      readonly profile: EInvoiceProfileName;
      readonly buildOptions: BuildInvoiceOptions;
      readonly check: BuildResult;
    };

export type IssueCreditNoteOutcome =
  | { readonly kind: "exists" }
  | { readonly kind: "order-missing" }
  | { readonly kind: "refund-missing" }
  | { readonly kind: "nothing-to-credit" }
  | { readonly kind: "issued"; readonly documentId: string; readonly documentNumber: string }
  | { readonly kind: "blocked"; readonly refusal: EinvoiceRefusal; readonly message: string };

export interface StoredInvoicedLinesMeta {
  readonly lines: readonly InvoicedLineValue[];
  readonly includesShipping: boolean;
  readonly correctedDocumentId?: string;
}

export interface StoredTaxDecisionMeta {
  readonly decisions: readonly TaxDecision[];
  readonly vatIdEvidence: VatIdEvidence | null;
}

export function invoiceIdempotencyKey(orderId: string, fulfillmentId: string): string {
  return `invoice:${orderId}:${fulfillmentId}`;
}

export function creditNoteIdempotencyKey(orderId: string, refundId: string): string {
  return `credit-note:${orderId}:${refundId}`;
}

export function parseStoredInvoicedLines(json: string | null): StoredInvoicedLinesMeta {
  if (json === null || json === "") {
    return { lines: [], includesShipping: false };
  }
  try {
    const parsed = JSON.parse(json) as Partial<StoredInvoicedLinesMeta>;
    return {
      lines: Array.isArray(parsed.lines) ? parsed.lines : [],
      includesShipping: Boolean(parsed.includesShipping),
      ...(typeof parsed.correctedDocumentId === "string"
        ? { correctedDocumentId: parsed.correctedDocumentId }
        : {}),
    };
  } catch {
    return { lines: [], includesShipping: false };
  }
}

export function parseStoredTaxDecision(json: string | null): StoredTaxDecisionMeta | null {
  if (json === null || json === "") return null;
  try {
    const parsed = JSON.parse(json) as Partial<StoredTaxDecisionMeta>;
    if (!Array.isArray(parsed.decisions)) return null;
    return {
      decisions: parsed.decisions,
      vatIdEvidence: parsed.vatIdEvidence ?? null,
    };
  } catch {
    return null;
  }
}

export function standingInvoices<Invoice extends { readonly idempotencyKey: string }>(
  order: VendureOrderLike,
  invoices: readonly Invoice[],
): readonly Invoice[] {
  const orderId = String(order.id);
  const canceledKeys = new Set(
    (order.fulfillments ?? [])
      .filter((f) => f.state === "Cancelled")
      .map((f) => invoiceIdempotencyKey(orderId, String(f.id))),
  );
  return invoices.filter((inv) => !canceledKeys.has(inv.idempotencyKey));
}

export function buildPlannedLineValues(
  shipment: ShipmentScope,
  built: BuildResult,
): readonly InvoicedLineValue[] {
  return invoicedLineValues(
    shipment.lines.map((line) => ({
      orderLineId: line.orderLineId,
      allowance: line.allowance,
      orderDiscountShare: line.orderDiscountShare,
    })),
    built.invoice.lines,
  );
}

@Injectable()
export class EinvoiceService {
  readonly storage: EinvoiceStorageStrategy;

  constructor(
    @Inject(EINVOICE_PLUGIN_OPTIONS) readonly options: EinvoiceVendurePluginOptions,
    private readonly connection: TransactionalConnection,
    private readonly configService: ConfigService,
    private readonly eventBus: EventBus,
  ) {
    assertValidOptions(options);
    this.storage =
      options.storageStrategy ??
      new LocalEinvoiceStorageStrategy(options.storageDir ?? "./einvoice-storage");
  }

  get moneyPrecision(): number {
    return this.configService.entityOptions.moneyStrategy?.precision ?? 2;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private issuedInvoicesSource(ctx: RequestContext): InvoiceRecordSource {
    const repo = this.connection.getRepository(ctx, EinvoiceDocument);
    return {
      hasInvoice: async (key: string): Promise<boolean> => {
        const count = await repo.count({ where: { idempotencyKey: key } });
        return count > 0;
      },
      invoicesOfOrder: async (orderId: string): Promise<readonly InvoiceRecordForPlan[]> => {
        const docs = await repo.find({
          where: { orderId, type: "invoice" },
          order: { createdAt: "ASC" },
        });
        return docs.map((doc) => {
          const meta = parseStoredInvoicedLines(doc.invoicedLinesJson);
          return {
            idempotencyKey: doc.idempotencyKey,
            invoicedLines: meta.lines,
            includesShipping: meta.includesShipping,
          };
        });
      },
    };
  }

  private async loadOrder(ctx: RequestContext, orderId: string): Promise<Order | null> {
    return this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId as never },
      relations: ORDER_RELATIONS,
    });
  }

  /**
   * Pure decision phase for a fulfillment invoice: performs reads and VAT-ID checks only.
   * Zero DB writes, zero storage writes, zero EventBus emits, zero counter increments.
   */
  async planInvoiceForFulfillment(
    ctx: RequestContext,
    request: IssueInvoiceRequest,
    overrides: IssuancePlanOverrides = {},
  ): Promise<InvoicePlan> {
    const orderId = toDbIdString(request.orderId);
    const fulfillmentId = toDbIdString(request.fulfillmentId);
    const idempotencyKey = invoiceIdempotencyKey(orderId, fulfillmentId);
    const invoices = overrides.invoices ?? this.issuedInvoicesSource(ctx);

    if (await invoices.hasInvoice(idempotencyKey)) {
      return { kind: "exists" };
    }

    const orderEntity = await this.loadOrder(ctx, orderId);
    if (orderEntity === null) {
      return { kind: "order-missing" };
    }
    const order = orderEntity as unknown as VendureOrderLike;

    const fulfillment = (order.fulfillments ?? []).find((f) => String(f.id) === fulfillmentId);
    if (fulfillment?.state === "Cancelled") {
      return { kind: "fulfillment-canceled" };
    }

    const commerce = await import("@normwerk/einvoice-commerce");
    const issueDate = issueDateInSellerTimeZone(this.options.seller.countryCode, this.now());
    const vatIdVerifier = overrides.vatIdVerifier ?? this.options.vatIdVerifier;
    const precision = this.moneyPrecision;

    const prepare = async () => {
      if (fulfillment === undefined) {
        throw new PluginError(
          "FULFILLMENT_MISSING",
          `Order ${orderId} has no fulfillment ${fulfillmentId} to invoice.`,
        );
      }

      const others = standingInvoices(order, await invoices.invoicesOfOrder(orderId));
      const invoicedBefore: LineInvoicedBefore[] = others.flatMap((inv) =>
        inv.invoicedLines.map((l) => ({
          orderLineId: l.orderLineId,
          quantity: l.quantity,
          ...(l.allowance === undefined ? {} : { allowance: l.allowance }),
          ...(l.orderDiscountShare === undefined
            ? {}
            : { orderDiscountShare: l.orderDiscountShare }),
        })),
      );
      const includesShipping = !others.some((inv) => inv.includesShipping);
      const deliveryDate = issueDateInSellerTimeZone(
        this.options.seller.countryCode,
        fulfillment.createdAt ? new Date(fulfillment.createdAt) : this.now(),
      );

      const shipment = buildShipmentScope(
        order,
        fulfillment as VendureFulfillmentLike,
        invoicedBefore,
        includesShipping,
        deliveryDate,
        precision,
      );

      const input = mapOrderToCommerceInvoiceInput(order, {
        seller: this.options.seller,
        kind: "invoice",
        issueDate,
        payment: this.options.payment,
        ossRegistered: this.options.ossRegistered,
        shipment,
        moneyPrecision: precision,
      });

      const profile = commerce.selectProfile({
        sellerCountry: this.options.seller.countryCode,
        buyerCountry: input.buyer.countryCode,
        leitwegId: input.references?.leitwegId,
        preferredProfile: this.options.defaultProfile,
      });

      const vatIdEvidence =
        vatIdVerifier !== undefined && input.taxContext.buyerVatId !== undefined
          ? await vatIdVerifier.verify(input.taxContext.buyerVatId, this.now())
          : undefined;

      const buildOptions: BuildInvoiceOptions = {
        ...(vatIdEvidence === undefined ? {} : { vatIdEvidence }),
        ...(this.options.defaultProfile !== undefined
          ? { preferredProfile: this.options.defaultProfile }
          : {}),
      };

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

    const reconciliation = reconcileWithCharged(
      prepared.check.invoice,
      chargedForShipment(order, prepared.shipment, precision),
    );
    if (reconciliation.outcome === "block") {
      return {
        kind: "blocked",
        block: reconciliation.block,
        order,
        ...prepared,
      };
    }

    return {
      kind: "ready",
      order,
      ...prepared,
      notice: reconciliation.outcome === "notice" ? reconciliation.notice : null,
    };
  }

  /**
   * Commit phase for a planned fulfillment invoice: records refusals or numbers, serializes,
   * stores artifacts privately, persists `EinvoiceDocument`, emits events, and optionally delivers via Peppol.
   */
  async commitPlannedInvoice(
    ctx: RequestContext,
    request: IssueInvoiceRequest,
    plan: InvoicePlan,
  ): Promise<IssueInvoiceOutcome> {
    const orderId = toDbIdString(request.orderId);
    const fulfillmentId = toDbIdString(request.fulfillmentId);
    const idempotencyKey = invoiceIdempotencyKey(orderId, fulfillmentId);

    switch (plan.kind) {
      case "exists":
      case "order-missing":
        return plan;
      case "fulfillment-canceled":
        await this.clearRefusal(ctx, idempotencyKey);
        return plan;
      case "refused": {
        const { code } = errorCodeOf(plan.error);
        const reason =
          code === "INTERNAL_ERROR"
            ? errorForLog(plan.error)
            : plan.error instanceof Error
              ? plan.error.message
              : String(plan.error);
        return this.recordRefusal(ctx, {
          orderId,
          fulfillmentId,
          refundId: null,
          type: "invoice",
          idempotencyKey,
          code,
          reason,
        });
      }
      case "blocked":
        return this.recordRefusal(ctx, {
          orderId,
          fulfillmentId,
          refundId: null,
          type: "invoice",
          idempotencyKey,
          code: plan.block.code,
          reason: describeChargedReconciliation(plan.block),
        });
      case "ready":
        return this.commitReadyInvoice(ctx, orderId, fulfillmentId, idempotencyKey, plan);
    }
  }

  async issueInvoiceForFulfillment(
    ctx: RequestContext,
    request: IssueInvoiceRequest,
  ): Promise<IssueInvoiceOutcome> {
    const plan = await this.planInvoiceForFulfillment(ctx, request);
    return this.commitPlannedInvoice(ctx, request, plan);
  }

  private async commitReadyInvoice(
    ctx: RequestContext,
    orderId: string,
    fulfillmentId: string,
    idempotencyKey: string,
    plan: ReadyInvoicePlan,
  ): Promise<IssueInvoiceOutcome> {
    const commerce = await import("@normwerk/einvoice-commerce");
    const precision = this.moneyPrecision;

    const writtenKeys: string[] = [];
    let savedDoc: EinvoiceDocument | null = null;
    let builtResult!: BuildResult;
    let xml = "";

    try {
      const outcome = await this.connection.withTransaction(ctx, async (txCtx) => {
        const existing = await this.connection
          .getRepository(txCtx, EinvoiceDocument)
          .findOne({ where: { idempotencyKey } });
        if (existing !== null) {
          return { created: false as const, doc: existing };
        }

        const numberer =
          this.options.numberer ??
          new commerce.SequentialNumberer(new EinvoiceNumberingStore(this.connection, txCtx));
        const documentNumber = await numberer.next({
          kind: "invoice",
          issueDate: plan.input.document.issueDate,
        });

        const paidAmount = orderPaidInFull(plan.order, precision)
          ? plan.check.invoice.totals.totalAmountWithVat
          : undefined;

        builtResult = commerce.buildInvoice(
          {
            ...plan.input,
            paidAmount,
            document: { ...plan.input.document, number: documentNumber },
          },
          plan.buildOptions,
        );

        for (const warning of builtResult.warnings) {
          Logger.warn(`order ${orderId}: ${warning.message} [${warning.code}]`, LOG_CONTEXT);
        }
        if (plan.notice !== null) {
          Logger.warn(
            `order ${orderId}: invoice ${documentNumber} issued with notice — ${describeChargedReconciliation(plan.notice)} [${plan.notice.code}]`,
            LOG_CONTEXT,
          );
        }

        const serialized = await serializeInvoiceForProfile(builtResult.invoice, plan.profile);
        xml = serialized.xml;

        let pdfStorageKey: string | null = null;
        if (serialized.format === "cii" && this.options.basePdf !== undefined) {
          const basePdfBytes = await this.options.basePdf(builtResult.invoice);
          const pdfResult = await documentPdf(basePdfBytes, xml, {
            profile: zugferdProfileOf(plan.profile),
            title: documentNumber,
          });
          if (pdfResult.pdfNotice !== null) {
            Logger.warn(
              `order ${orderId}: invoice ${documentNumber} — ${describePdfNotice(pdfResult.pdfNotice)} [${pdfResult.pdfNotice.code}]`,
              LOG_CONTEXT,
            );
          }
          if (pdfResult.pdfBytes !== undefined) {
            const pdfKey = buildArtifactStorageKey(orderId, documentNumber, "pdf");
            pdfStorageKey = await this.storage.writeFile(pdfKey, pdfResult.pdfBytes);
            writtenKeys.push(pdfStorageKey);
          }
        }

        const xmlKey = buildArtifactStorageKey(orderId, documentNumber, "xml");
        const xmlStorageKey = await this.storage.writeFile(xmlKey, Buffer.from(xml, "utf8"));
        writtenKeys.push(xmlStorageKey);

        const restsOnVatId = builtResult.decisions.some((d) => d.categoryCode === "K");
        const taxDecisionMeta: StoredTaxDecisionMeta = {
          decisions: builtResult.decisions,
          vatIdEvidence: restsOnVatId ? (builtResult.vatIdEvidence ?? null) : null,
        };
        const invoicedLinesMeta: StoredInvoicedLinesMeta = {
          lines: buildPlannedLineValues(plan.shipment, builtResult),
          includesShipping: plan.shipment.includesShipping,
        };

        const entity = new EinvoiceDocument({
          orderId,
          fulfillmentId,
          refundId: null,
          documentNumber,
          type: "invoice",
          format: serialized.format,
          profile: plan.profile,
          idempotencyKey,
          xmlStorageKey,
          pdfStorageKey,
          noticeCode: plan.notice?.code ?? null,
          deliveryStatus: null,
          deliveryTransmissionId: null,
          deliveryError: null,
          taxDecisionJson: JSON.stringify(taxDecisionMeta),
          invoicedLinesJson: JSON.stringify(invoicedLinesMeta),
        });
        const persisted = await this.connection.getRepository(txCtx, EinvoiceDocument).save(entity);
        return { created: true as const, doc: persisted };
      });

      if (!outcome.created) {
        return { kind: "exists" };
      }
      savedDoc = outcome.doc;
    } catch (error) {
      for (const key of writtenKeys) {
        await this.storage.deleteFile(key).catch(() => undefined);
      }
      throw error;
    }

    await this.clearRefusal(ctx, idempotencyKey);
    await this.eventBus.publish(
      new EinvoiceDocumentIssuedEvent(
        ctx,
        String(savedDoc.id),
        orderId,
        "invoice",
        savedDoc.documentNumber,
        fulfillmentId,
        undefined,
        plan.notice?.code,
      ),
    );

    await deliverPeppolIfEnabled({
      ctx,
      options: this.options,
      connection: this.connection,
      eventBus: this.eventBus,
      document: savedDoc,
      profile: plan.profile,
      documentKind: "invoice",
      documentNumber: savedDoc.documentNumber,
      xml,
      invoice: builtResult.invoice,
      idempotencyKey,
    });

    return {
      kind: "issued",
      documentId: String(savedDoc.id),
      documentNumber: savedDoc.documentNumber,
      notice: plan.notice,
    };
  }

  /**
   * Pure decision phase for a refund credit note (381): uses `Refund.total` + `Refund.lines`,
   * ignoring deprecated `Refund.items`/`shipping`/`adjustment`. Zero writes.
   */
  async planCreditNoteForRefund(
    ctx: RequestContext,
    request: IssueCreditNoteRequest,
    overrides: IssuancePlanOverrides = {},
  ): Promise<CreditNotePlan> {
    const orderId = toDbIdString(request.orderId);
    const refundId = toDbIdString(request.refundId);
    const idempotencyKey = creditNoteIdempotencyKey(orderId, refundId);
    const docRepo = this.connection.getRepository(ctx, EinvoiceDocument);

    const existingCount = await docRepo.count({ where: { idempotencyKey } });
    if (existingCount > 0) {
      return { kind: "exists" };
    }

    const orderEntity = await this.loadOrder(ctx, orderId);
    if (orderEntity === null) {
      return { kind: "order-missing" };
    }
    const order = orderEntity as unknown as VendureOrderLike;

    const refundEntity = await this.connection.getRepository(ctx, Refund).findOne({
      where: { id: refundId as never },
      relations: ["lines", "lines.orderLine", "payment"],
    });
    if (refundEntity === null) {
      return { kind: "refund-missing" };
    }

    const orderInvoices = await docRepo.find({
      where: { orderId, type: "invoice" },
      order: { createdAt: "ASC" },
    });
    if (orderInvoices.length === 0) {
      return {
        kind: "refused",
        error: new PluginError(
          "MISSING_ORIGINAL_INVOICE",
          `Order ${orderId} has no issued invoice to credit for refund ${refundId}.`,
        ),
      };
    }

    const precision = this.moneyPrecision;
    const refundLines = (refundEntity.lines ?? []) as unknown as VendureRefundLineLike[];
    const targetInvoice = this.selectInvoiceForRefund(
      orderId,
      refundId,
      refundLines,
      orderInvoices,
    );
    if (targetInvoice instanceof Error) {
      return { kind: "refused", error: targetInvoice };
    }

    const invoiceXml = (await this.storage.readFile(targetInvoice.xmlStorageKey)).toString("utf8");
    const invoiceIssueDate: IsoDate = extractIssueDateFromXml(invoiceXml);
    const invoiceDeliveryDate: IsoDate | undefined = extractDeliveryDateFromXml(invoiceXml);
    const invoiceTotal: Amount = extractGrandTotalFromXml(invoiceXml);

    const allOrderCreditNotes = await docRepo.find({
      where: { orderId, type: "credit-note" },
      order: { createdAt: "ASC" },
    });
    const invoiceCreditNotes = allOrderCreditNotes.filter((cn) => {
      const meta = parseStoredInvoicedLines(cn.invoicedLinesJson);
      return meta.correctedDocumentId === String(targetInvoice.id);
    });

    const creditedTotals: Amount[] = [];
    const uncreditedCents = new Map<string, number>(
      extractGrossByRateFromXml(invoiceXml).map((entry) => [
        entry.rate,
        Math.round(Number(entry.gross) * 100),
      ]),
    );
    for (const cn of invoiceCreditNotes) {
      const cnXml = (await this.storage.readFile(cn.xmlStorageKey)).toString("utf8");
      creditedTotals.push(extractGrandTotalFromXml(cnXml));
      for (const entry of extractGrossByRateFromXml(cnXml)) {
        uncreditedCents.set(
          entry.rate,
          (uncreditedCents.get(entry.rate) ?? 0) - Math.round(Number(entry.gross) * 100),
        );
      }
    }

    const requestedGross = minorToAmount(refundEntity.total, precision);
    const tolerance = (
      0.01 *
      (order.lines.length + (order.shippingLines?.length ?? 0) + 1)
    ).toFixed(2);
    const scope = decideCreditScope({
      requested: requestedGross,
      invoiceTotal,
      creditedTotals,
      tolerance,
    });
    if (scope.kind === "none") {
      return { kind: "nothing-to-credit" };
    }

    const commerce = await import("@normwerk/einvoice-commerce");
    const issueDate = issueDateInSellerTimeZone(this.options.seller.countryCode, this.now());
    const vatIdVerifier = overrides.vatIdVerifier ?? this.options.vatIdVerifier;

    const prepare = async () => {
      const invoiceMeta = parseStoredInvoicedLines(targetInvoice.invoicedLinesJson);
      const shipmentScope: ShipmentScope | undefined =
        invoiceMeta.lines.length === 0
          ? undefined
          : {
              lines: invoiceMeta.lines.map((l) => ({
                orderLineId: l.orderLineId,
                quantity: l.quantity,
                allowance: l.allowance ?? "0.00",
                orderDiscountShare: l.orderDiscountShare ?? "0.00",
                invoicedRate: l.rate,
              })),
              includesShipping: invoiceMeta.includesShipping,
              deliveryDate: invoiceDeliveryDate ?? invoiceIssueDate,
            };

      let input = mapOrderToCommerceInvoiceInput(order, {
        seller: this.options.seller,
        kind: "credit-note",
        issueDate,
        payment: this.options.payment,
        ossRegistered: this.options.ossRegistered,
        shipment: shipmentScope,
        correctedInvoice: {
          number: targetInvoice.documentNumber,
          issueDate: invoiceIssueDate,
        },
        moneyPrecision: precision,
      });

      const profile = commerce.selectProfile({
        sellerCountry: this.options.seller.countryCode,
        buyerCountry: input.buyer.countryCode,
        leitwegId: input.references?.leitwegId,
        preferredProfile: this.options.defaultProfile,
      });

      const storedDecisionMeta = parseStoredTaxDecision(targetInvoice.taxDecisionJson);
      const correctedInvoiceDecision =
        storedDecisionMeta !== null &&
        storedDecisionMeta.decisions.length === 1 &&
        storedDecisionMeta.decisions[0]?.scope.kind === "document"
          ? storedDecisionMeta.decisions[0]
          : undefined;

      const vatIdEvidence =
        correctedInvoiceDecision !== undefined
          ? (storedDecisionMeta?.vatIdEvidence ?? undefined)
          : vatIdVerifier !== undefined && input.taxContext.buyerVatId !== undefined
            ? await vatIdVerifier.verify(input.taxContext.buyerVatId, this.now())
            : undefined;

      if (scope.kind === "partial") {
        const decision =
          correctedInvoiceDecision ?? commerce.decideVatCategory(input.taxContext, vatIdEvidence);
        const lineRates = input.lines.map((line) =>
          rateKey(
            line.invoicedVatRate ??
              commerce.resolveLineRate(
                decision,
                input.taxContext,
                line.taxRateKind,
                line.chargedVatRate,
                invoiceDeliveryDate ?? invoiceIssueDate,
              ),
          ),
        );
        const uncreditedByRate = [...uncreditedCents.entries()].map(([rate, cents]) => ({
          rate,
          gross: (Math.max(0, cents) / 100).toFixed(2),
        }));
        const returns = refundLinesToCredit(refundId, refundLines, invoiceMeta.lines);
        const pieces = commerce.allocateCreditAcrossRates({
          amount: scope.gross,
          returns,
          uncreditedByRate,
        });

        const restRates = new Set(
          pieces.filter((p) => p.returnId === undefined).map((p) => rateKey(p.rate)),
        );
        const partialLines: PartialCreditNoteLine[] = [];
        for (const kind of ["return", "rest"] as const) {
          for (const rate of [...new Set(lineRates)]) {
            const cents = pieces
              .filter(
                (p) =>
                  rateKey(p.rate) === rate && (kind === "return") === (p.returnId !== undefined),
              )
              .reduce((sum, p) => sum + Math.round(Number(p.gross) * 100), 0);
            if (cents === 0) continue;
            const matchingLine = input.lines[lineRates.indexOf(rate)];
            partialLines.push({
              gross: (cents / 100).toFixed(2),
              taxRateKind: matchingLine?.taxRateKind,
              chargedVatRate: matchingLine?.chargedVatRate,
              invoicedVatRate: matchingLine?.invoicedVatRate,
              label:
                kind === "return"
                  ? "Rückgabe / Return"
                  : restRates.size > 1
                    ? `Teilerstattung / Partial refund (anteilig ${rate} %)`
                    : "Teilerstattung / Partial refund",
            });
          }
        }
        input = toPartialCreditNoteInput(input, partialLines, targetInvoice.documentNumber);
      }

      const buildOptions: BuildInvoiceOptions = {
        ...(vatIdEvidence === undefined ? {} : { vatIdEvidence }),
        ...(correctedInvoiceDecision === undefined ? {} : { correctedInvoiceDecision }),
        ...(this.options.defaultProfile !== undefined
          ? { preferredProfile: this.options.defaultProfile }
          : {}),
      };

      const check = commerce.buildInvoice(
        { ...input, document: { ...input.document, number: UNALLOCATED_DOCUMENT_NUMBER } },
        buildOptions,
      );

      return { input, profile, buildOptions, check };
    };

    try {
      const prepared = await prepare();
      return {
        kind: "ready",
        order,
        correctedInvoiceId: String(targetInvoice.id),
        ...prepared,
      };
    } catch (error) {
      return { kind: "refused", error };
    }
  }

  private selectInvoiceForRefund(
    orderId: string,
    refundId: string,
    refundLines: readonly VendureRefundLineLike[],
    invoices: readonly EinvoiceDocument[],
  ): EinvoiceDocument | PluginError {
    const [singleInvoice] = invoices;
    if (invoices.length === 1 && singleInvoice) {
      return singleInvoice;
    }
    const lineIds = refundLines
      .map((l) => l.orderLineId ?? l.orderLine?.id)
      .filter((id): id is string | number => id !== undefined && id !== null)
      .map((id) => String(id));

    if (lineIds.length > 0) {
      const matching = invoices.filter((inv) => {
        const meta = parseStoredInvoicedLines(inv.invoicedLinesJson);
        const invLineIds = new Set(meta.lines.map((l) => l.orderLineId));
        return lineIds.some((id) => invLineIds.has(id));
      });
      const [singleMatching] = matching;
      if (matching.length === 1 && singleMatching) {
        return singleMatching;
      }
    }

    return new PluginError(
      "REFUND_NEEDS_MANUAL_CREDIT",
      `Order ${orderId} has ${invoices.length} invoices and refund ${refundId} cannot be assigned unambiguously to a single invoice.`,
    );
  }

  async commitPlannedCreditNote(
    ctx: RequestContext,
    request: IssueCreditNoteRequest,
    plan: CreditNotePlan,
  ): Promise<IssueCreditNoteOutcome> {
    const orderId = toDbIdString(request.orderId);
    const refundId = toDbIdString(request.refundId);
    const idempotencyKey = creditNoteIdempotencyKey(orderId, refundId);

    switch (plan.kind) {
      case "exists":
      case "order-missing":
      case "refund-missing":
      case "nothing-to-credit":
        return plan;
      case "refused": {
        const { code } = errorCodeOf(plan.error);
        const reason =
          code === "INTERNAL_ERROR"
            ? errorForLog(plan.error)
            : plan.error instanceof Error
              ? plan.error.message
              : String(plan.error);
        return this.recordRefusal(ctx, {
          orderId,
          fulfillmentId: null,
          refundId,
          type: "credit-note",
          idempotencyKey,
          code,
          reason,
        });
      }
      case "ready": {
        const commerce = await import("@normwerk/einvoice-commerce");
        const writtenKeys: string[] = [];
        let savedDoc: EinvoiceDocument | null = null;
        let builtResult!: BuildResult;
        let xml = "";

        try {
          const outcome = await this.connection.withTransaction(ctx, async (txCtx) => {
            const existing = await this.connection
              .getRepository(txCtx, EinvoiceDocument)
              .findOne({ where: { idempotencyKey } });
            if (existing !== null) {
              return { created: false as const, doc: existing };
            }

            const numberer =
              this.options.numberer ??
              new commerce.SequentialNumberer(new EinvoiceNumberingStore(this.connection, txCtx));
            const documentNumber = await numberer.next({
              kind: "credit-note",
              issueDate: plan.input.document.issueDate,
            });

            builtResult = commerce.buildInvoice(
              { ...plan.input, document: { ...plan.input.document, number: documentNumber } },
              plan.buildOptions,
            );

            for (const warning of builtResult.warnings) {
              Logger.warn(`order ${orderId}: ${warning.message} [${warning.code}]`, LOG_CONTEXT);
            }

            const serialized = await serializeInvoiceForProfile(builtResult.invoice, plan.profile);
            xml = serialized.xml;

            let pdfStorageKey: string | null = null;
            if (serialized.format === "cii" && this.options.basePdf !== undefined) {
              const basePdfBytes = await this.options.basePdf(builtResult.invoice);
              const pdfResult = await documentPdf(basePdfBytes, xml, {
                profile: zugferdProfileOf(plan.profile),
                title: documentNumber,
              });
              if (pdfResult.pdfBytes !== undefined) {
                const pdfKey = buildArtifactStorageKey(orderId, documentNumber, "pdf");
                pdfStorageKey = await this.storage.writeFile(pdfKey, pdfResult.pdfBytes);
                writtenKeys.push(pdfStorageKey);
              }
            }

            const xmlKey = buildArtifactStorageKey(orderId, documentNumber, "xml");
            const xmlStorageKey = await this.storage.writeFile(xmlKey, Buffer.from(xml, "utf8"));
            writtenKeys.push(xmlStorageKey);

            const restsOnVatId = builtResult.decisions.some((d) => d.categoryCode === "K");
            const taxDecisionMeta: StoredTaxDecisionMeta = {
              decisions: builtResult.decisions,
              vatIdEvidence: restsOnVatId ? (builtResult.vatIdEvidence ?? null) : null,
            };
            const invoicedLinesMeta: StoredInvoicedLinesMeta = {
              lines: [],
              includesShipping: false,
              correctedDocumentId: plan.correctedInvoiceId,
            };

            const entity = new EinvoiceDocument({
              orderId,
              fulfillmentId: null,
              refundId,
              documentNumber,
              type: "credit-note",
              format: serialized.format,
              profile: plan.profile,
              idempotencyKey,
              xmlStorageKey,
              pdfStorageKey,
              noticeCode: null,
              deliveryStatus: null,
              deliveryTransmissionId: null,
              deliveryError: null,
              taxDecisionJson: JSON.stringify(taxDecisionMeta),
              invoicedLinesJson: JSON.stringify(invoicedLinesMeta),
            });
            const persisted = await this.connection
              .getRepository(txCtx, EinvoiceDocument)
              .save(entity);
            return { created: true as const, doc: persisted };
          });

          if (!outcome.created) {
            return { kind: "exists" };
          }
          savedDoc = outcome.doc;
        } catch (error) {
          for (const key of writtenKeys) {
            await this.storage.deleteFile(key).catch(() => undefined);
          }
          throw error;
        }

        await this.clearRefusal(ctx, idempotencyKey);
        await this.eventBus.publish(
          new EinvoiceDocumentIssuedEvent(
            ctx,
            String(savedDoc.id),
            orderId,
            "credit-note",
            savedDoc.documentNumber,
            undefined,
            refundId,
          ),
        );

        await deliverPeppolIfEnabled({
          ctx,
          options: this.options,
          connection: this.connection,
          eventBus: this.eventBus,
          document: savedDoc,
          profile: plan.profile,
          documentKind: "credit-note",
          documentNumber: savedDoc.documentNumber,
          xml,
          invoice: builtResult.invoice,
          idempotencyKey,
        });

        return {
          kind: "issued",
          documentId: String(savedDoc.id),
          documentNumber: savedDoc.documentNumber,
        };
      }
    }
  }

  async issueCreditNoteForRefund(
    ctx: RequestContext,
    request: IssueCreditNoteRequest,
  ): Promise<IssueCreditNoteOutcome> {
    const plan = await this.planCreditNoteForRefund(ctx, request);
    return this.commitPlannedCreditNote(ctx, request, plan);
  }

  private async recordRefusal(
    ctx: RequestContext,
    params: {
      readonly orderId: string;
      readonly fulfillmentId: string | null;
      readonly refundId: string | null;
      readonly type: "invoice" | "credit-note";
      readonly idempotencyKey: string;
      readonly code: string;
      readonly reason: string;
    },
  ): Promise<{
    readonly kind: "blocked";
    readonly refusal: EinvoiceRefusal;
    readonly message: string;
  }> {
    const repo = this.connection.getRepository(ctx, EinvoiceRefusal);
    let refusal = await repo.findOne({ where: { idempotencyKey: params.idempotencyKey } });
    if (refusal === null) {
      refusal = new EinvoiceRefusal({
        orderId: params.orderId,
        fulfillmentId: params.fulfillmentId,
        refundId: params.refundId,
        code: params.code,
        reason: params.reason,
        idempotencyKey: params.idempotencyKey,
      });
    } else {
      refusal.code = params.code;
      refusal.reason = params.reason;
    }
    const saved = await repo.save(refusal);
    Logger.warn(
      `order ${params.orderId}: ${params.type} not issued — ${params.reason} [${params.code}]`,
      LOG_CONTEXT,
    );
    await this.eventBus.publish(
      new EinvoiceIssuanceBlockedEvent(
        ctx,
        String(saved.id),
        params.orderId,
        params.type,
        params.code,
        params.fulfillmentId ?? undefined,
        params.refundId ?? undefined,
      ),
    );
    return { kind: "blocked", refusal: saved, message: params.reason };
  }

  private async clearRefusal(ctx: RequestContext, idempotencyKey: string): Promise<void> {
    await this.connection.getRepository(ctx, EinvoiceRefusal).delete({ idempotencyKey });
  }

  async getDocumentsForOrder(ctx: RequestContext, orderId: string): Promise<EinvoiceDocument[]> {
    return this.connection.getRepository(ctx, EinvoiceDocument).find({
      where: { orderId: toDbIdString(orderId) },
      order: { createdAt: "ASC" },
    });
  }

  async getRefusalsForOrder(ctx: RequestContext, orderId: string): Promise<EinvoiceRefusal[]> {
    return this.connection.getRepository(ctx, EinvoiceRefusal).find({
      where: { orderId: toDbIdString(orderId) },
      order: { createdAt: "ASC" },
    });
  }

  async getDocumentById(ctx: RequestContext, id: string): Promise<EinvoiceDocument | null> {
    return this.connection.getRepository(ctx, EinvoiceDocument).findOne({
      where: { id: id as never },
    });
  }

  async readArtifact(
    doc: EinvoiceDocument,
    artifact: "xml" | "pdf",
  ): Promise<{ readonly bytes: Buffer; readonly filename: string; readonly contentType: string }> {
    if (artifact === "xml") {
      const bytes = await this.storage.readFile(doc.xmlStorageKey);
      return {
        bytes,
        filename: `${doc.documentNumber}.xml`,
        contentType: "application/xml; charset=utf-8",
      };
    }
    if (doc.pdfStorageKey === null) {
      throw new PluginError(
        "INTERNAL_ERROR",
        `Document ${doc.documentNumber} has no PDF artifact.`,
      );
    }
    const bytes = await this.storage.readFile(doc.pdfStorageKey);
    return {
      bytes,
      filename: `${doc.documentNumber}.pdf`,
      contentType: "application/pdf",
    };
  }

  async retryFulfillment(
    ctx: RequestContext,
    fulfillmentId: string,
  ): Promise<{
    readonly issuedCount: number;
    readonly blockedCount: number;
    readonly outcomes: IssueInvoiceOutcome[];
  }> {
    const fulfillment = await this.connection.getRepository(ctx, Fulfillment).findOne({
      where: { id: fulfillmentId as never },
      relations: ["lines", "lines.orderLine", "lines.orderLine.order"],
    });
    if (fulfillment === null) {
      throw new PluginError("FULFILLMENT_MISSING", `Fulfillment ${fulfillmentId} not found.`);
    }
    const orderIds = [
      ...new Set(
        (fulfillment.lines ?? [])
          .map((l) => l.orderLine?.order?.id)
          .filter((id): id is string | number => id !== undefined && id !== null)
          .map((id) => String(id)),
      ),
    ];
    const outcomes: IssueInvoiceOutcome[] = [];
    for (const orderId of orderIds) {
      outcomes.push(
        await this.issueInvoiceForFulfillment(ctx, {
          orderId,
          fulfillmentId: String(fulfillment.id),
        }),
      );
    }
    return {
      issuedCount: outcomes.filter((o) => o.kind === "issued").length,
      blockedCount: outcomes.filter((o) => o.kind === "blocked").length,
      outcomes,
    };
  }

  async retryRefund(ctx: RequestContext, refundId: string): Promise<IssueCreditNoteOutcome> {
    const refund = await this.connection.getRepository(ctx, Refund).findOne({
      where: { id: refundId as never },
      relations: ["lines", "lines.orderLine", "lines.orderLine.order", "payment", "payment.order"],
    });
    if (refund === null) {
      throw new PluginError("REFUND_MISSING", `Refund ${refundId} not found.`);
    }
    const orderId = refund.payment?.order?.id ?? refund.lines?.[0]?.orderLine?.order?.id;
    if (orderId === undefined || orderId === null) {
      throw new PluginError("REFUND_MISSING", `Refund ${refundId} is not linked to an order.`);
    }
    return this.issueCreditNoteForRefund(ctx, {
      orderId: String(orderId),
      refundId: String(refund.id),
    });
  }
}
