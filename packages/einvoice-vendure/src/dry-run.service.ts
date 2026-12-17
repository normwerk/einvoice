import { Injectable } from "@nestjs/common";
import type { VatIdEvidence, VatIdVerifier } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import { Order, RequestContext, TransactionalConnection } from "@vendure/core";
import { serializeInvoiceForProfile } from "./delivery.js";
import {
  buildPlannedLineValues,
  EinvoiceService,
  invoiceIdempotencyKey,
  type InvoiceRecordForPlan,
  type InvoiceRecordSource,
} from "./einvoice.service.js";
import { errorCodeOf, errorDocsUrl } from "./errors.js";
import {
  issueDateInSellerTimeZone,
  UNALLOCATED_DOCUMENT_NUMBER,
} from "./mapping/order-to-commerce-input.js";

export interface DryRunInput {
  readonly fromDate?: Date | string;
  readonly toDate?: Date | string;
  readonly includeIssued?: boolean;
}

export type DryRunAssessmentOutcome =
  | { readonly class: "would-issue"; readonly profile: string }
  | {
      readonly class: "would-issue-with-notice";
      readonly profile: string;
      readonly noticeCode: string;
    }
  | { readonly class: "would-refuse"; readonly code: string; readonly docsUrl: string }
  | { readonly class: "not-assessed"; readonly limitation: "CREDIT_NOTES_NOT_ASSESSED" };

export interface DryRunAssessment {
  readonly type: "invoice" | "credit-note";
  readonly orderId: string;
  readonly fulfillmentId?: string;
  readonly refundId?: string;
  readonly outcome: DryRunAssessmentOutcome;
}

export interface VendureDryRunReport {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly scope: {
    readonly fromDate: string | null;
    readonly toDate: string | null;
    readonly orders: number;
    readonly fulfillments: number;
    readonly alreadyInvoiced: number;
    readonly canceled: number;
  };
  readonly summary: {
    readonly wouldIssue: number;
    readonly wouldIssueWithNotice: number;
    readonly wouldRefuse: number;
    readonly notAssessed: number;
  };
  readonly vatIdChecks: {
    readonly distinct: number;
    readonly valid: number;
    readonly invalid: number;
    readonly unavailable: number;
  };
  readonly assessments: readonly DryRunAssessment[];
}

export interface VendureDryRunResult {
  readonly report: VendureDryRunReport;
  readonly xml: ReadonlyMap<string, string>;
}

class DryRunInvoiceRegister implements InvoiceRecordSource {
  private readonly planned = new Map<string, InvoiceRecordForPlan[]>();
  private readonly plannedKeys = new Set<string>();

  constructor(private readonly base: InvoiceRecordSource | null) {}

  async hasInvoice(idempotencyKey: string): Promise<boolean> {
    if (this.plannedKeys.has(idempotencyKey)) {
      return true;
    }
    return this.base !== null ? this.base.hasInvoice(idempotencyKey) : false;
  }

  async invoicesOfOrder(orderId: string): Promise<readonly InvoiceRecordForPlan[]> {
    const existing = this.base !== null ? await this.base.invoicesOfOrder(orderId) : [];
    return [...existing, ...(this.planned.get(orderId) ?? [])];
  }

  add(orderId: string, record: InvoiceRecordForPlan): void {
    this.planned.set(orderId, [...(this.planned.get(orderId) ?? []), record]);
    this.plannedKeys.add(record.idempotencyKey);
  }
}

class CachingVatIdVerifier implements VatIdVerifier {
  private readonly cache = new Map<string, Promise<VatIdEvidence>>();
  private valid = 0;
  private invalid = 0;
  private unavailable = 0;

  constructor(private readonly inner: VatIdVerifier) {}

  verify(vatId: string, now: Date): Promise<VatIdEvidence> {
    const key = vatId.trim().toUpperCase();
    const existing = this.cache.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const pending = this.inner.verify(vatId, now).then((evidence) => {
      if (evidence.status === "valid") this.valid += 1;
      else if (evidence.status === "invalid") this.invalid += 1;
      else this.unavailable += 1;
      return evidence;
    });
    this.cache.set(key, pending);
    return pending;
  }

  counts(): VendureDryRunReport["vatIdChecks"] {
    return {
      distinct: this.cache.size,
      valid: this.valid,
      invalid: this.invalid,
      unavailable: this.unavailable,
    };
  }
}

function toIsoDateOrNull(value: Date | string | undefined): string | null {
  if (value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

@Injectable()
export class EinvoiceDryRunService {
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly einvoiceService: EinvoiceService,
  ) {}

  /**
   * Simulates invoice planning across orders in `[fromDate, toDate]` without any DB writes,
   * counter increments, storage writes, or EventBus emissions.
   */
  async runDryRun(ctx: RequestContext, input: DryRunInput = {}): Promise<VendureDryRunReport> {
    return (await this.runDryRunWithXml(ctx, input)).report;
  }

  /**
   * Same zero-write dry-run simulation as `runDryRun`, also returning planned XML documents
   * keyed by fulfillment id for local conformance export (`exportVendureDryRun`).
   */
  async runDryRunWithXml(
    ctx: RequestContext,
    input: DryRunInput = {},
  ): Promise<VendureDryRunResult> {
    const sellerCountry = this.einvoiceService.options.seller.countryCode;
    const fromDay = toIsoDateOrNull(input.fromDate);
    const toDay = toIsoDateOrNull(input.toDate);
    const dayOf = (instant: Date | string): string =>
      issueDateInSellerTimeZone(sellerCountry, new Date(instant));

    const orders = await this.connection.getRepository(ctx, Order).find({
      relations: ["fulfillments", "payments", "payments.refunds"],
      order: { createdAt: "ASC" },
    });

    const baseSource: InvoiceRecordSource | null =
      input.includeIssued === false
        ? null
        : {
            hasInvoice: async (key: string): Promise<boolean> => {
              const orderId = key.split(":")[1] ?? "";
              const docs = await this.einvoiceService.getDocumentsForOrder(ctx, orderId);
              return docs.some((d) => d.idempotencyKey === key);
            },
            invoicesOfOrder: async (orderId: string): Promise<readonly InvoiceRecordForPlan[]> => {
              const docs = await this.einvoiceService.getDocumentsForOrder(ctx, orderId);
              return docs
                .filter((d) => d.type === "invoice")
                .map((d) => {
                  const parsed = d.invoicedLinesJson
                    ? (JSON.parse(d.invoicedLinesJson) as {
                        lines?: InvoiceRecordForPlan["invoicedLines"];
                        includesShipping?: boolean;
                      })
                    : {};
                  return {
                    idempotencyKey: d.idempotencyKey,
                    invoicedLines: parsed.lines ?? [],
                    includesShipping: Boolean(parsed.includesShipping),
                  };
                });
            },
          };

    const register = new DryRunInvoiceRegister(baseSource);
    const configuredVerifier = this.einvoiceService.options.vatIdVerifier;
    const verifier =
      configuredVerifier === undefined ? undefined : new CachingVatIdVerifier(configuredVerifier);

    const assessments: DryRunAssessment[] = [];
    const xml = new Map<string, string>();
    let countedOrders = 0;
    let countedFulfillments = 0;
    let alreadyInvoiced = 0;
    let canceled = 0;
    let wouldIssue = 0;
    let wouldIssueWithNotice = 0;
    let wouldRefuse = 0;
    let notAssessed = 0;

    const commerce = await import("@normwerk/einvoice-commerce");

    for (const order of orders) {
      if (!order.orderPlacedAt && order.active) {
        continue;
      }
      const orderId = String(order.id);
      const fulfillments = [...(order.fulfillments ?? [])].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      const inRange = (f: { readonly createdAt: Date }): boolean => {
        const day = dayOf(f.createdAt);
        if (fromDay !== null && day < fromDay) return false;
        if (toDay !== null && day > toDay) return false;
        return true;
      };
      if (fulfillments.length === 0 || !fulfillments.some(inRange)) {
        continue;
      }

      countedOrders += 1;

      for (const fulfillment of fulfillments) {
        const fulfillmentId = String(fulfillment.id);
        const reported = inRange(fulfillment);
        if (toDay !== null && dayOf(fulfillment.createdAt) > toDay) {
          break;
        }
        if (reported) {
          countedFulfillments += 1;
        }

        if (fulfillment.state === "Cancelled") {
          if (reported) canceled += 1;
          continue;
        }

        const plan = await this.einvoiceService.planInvoiceForFulfillment(
          ctx,
          { orderId, fulfillmentId },
          {
            invoices: register,
            ...(verifier === undefined ? {} : { vatIdVerifier: verifier }),
          },
        );

        switch (plan.kind) {
          case "exists":
            if (reported) alreadyInvoiced += 1;
            break;
          case "fulfillment-canceled":
            if (reported) canceled += 1;
            break;
          case "order-missing":
            break;
          case "refused": {
            const { code, docsUrl } = errorCodeOf(plan.error);
            if (reported) {
              wouldRefuse += 1;
              assessments.push({
                type: "invoice",
                orderId,
                fulfillmentId,
                outcome: { class: "would-refuse", code, docsUrl },
              });
            }
            break;
          }
          case "blocked": {
            const built = commerce.buildInvoice(
              {
                ...plan.input,
                document: { ...plan.input.document, number: UNALLOCATED_DOCUMENT_NUMBER },
              },
              plan.buildOptions,
            );
            register.add(orderId, {
              idempotencyKey: invoiceIdempotencyKey(orderId, fulfillmentId),
              invoicedLines: buildPlannedLineValues(plan.shipment, built),
              includesShipping: plan.shipment.includesShipping,
            });
            if (reported) {
              wouldRefuse += 1;
              assessments.push({
                type: "invoice",
                orderId,
                fulfillmentId,
                outcome: {
                  class: "would-refuse",
                  code: plan.block.code,
                  docsUrl: errorDocsUrl(plan.block.code),
                },
              });
            }
            break;
          }
          case "ready": {
            const built = commerce.buildInvoice(
              {
                ...plan.input,
                document: { ...plan.input.document, number: UNALLOCATED_DOCUMENT_NUMBER },
              },
              plan.buildOptions,
            );
            const { xml: serializedXml } = await serializeInvoiceForProfile(
              built.invoice,
              plan.profile,
            );
            register.add(orderId, {
              idempotencyKey: invoiceIdempotencyKey(orderId, fulfillmentId),
              invoicedLines: buildPlannedLineValues(plan.shipment, built),
              includesShipping: plan.shipment.includesShipping,
            });
            if (reported) {
              xml.set(fulfillmentId, serializedXml);
              if (plan.notice === null) {
                wouldIssue += 1;
                assessments.push({
                  type: "invoice",
                  orderId,
                  fulfillmentId,
                  outcome: { class: "would-issue", profile: plan.profile },
                });
              } else {
                wouldIssueWithNotice += 1;
                assessments.push({
                  type: "invoice",
                  orderId,
                  fulfillmentId,
                  outcome: {
                    class: "would-issue-with-notice",
                    profile: plan.profile,
                    noticeCode: plan.notice.code,
                  },
                });
              }
            }
            break;
          }
        }
      }

      const settledRefunds = (order.payments ?? []).flatMap((p) =>
        (p.refunds ?? []).filter((r) => r.state === "Settled"),
      );
      for (const refund of settledRefunds) {
        notAssessed += 1;
        assessments.push({
          type: "credit-note",
          orderId,
          refundId: String(refund.id),
          outcome: { class: "not-assessed", limitation: "CREDIT_NOTES_NOT_ASSESSED" },
        });
      }
    }

    const now = this.einvoiceService.options.now?.() ?? new Date();
    return {
      report: {
        schemaVersion: 1,
        generatedAt: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
        scope: {
          fromDate: fromDay,
          toDate: toDay,
          orders: countedOrders,
          fulfillments: countedFulfillments,
          alreadyInvoiced,
          canceled,
        },
        summary: {
          wouldIssue,
          wouldIssueWithNotice,
          wouldRefuse,
          notAssessed,
        },
        vatIdChecks: verifier?.counts() ?? {
          distinct: 0,
          valid: 0,
          invalid: 0,
          unavailable: 0,
        },
        assessments,
      },
      xml,
    };
  }
}
