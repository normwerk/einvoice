import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { EINVOICE_MODULE } from "./modules/einvoice/index.js";
import type EinvoiceModuleService from "./modules/einvoice/service.js";
import type {
  EinvoiceDocumentRecord,
  MedusaSellerOptions,
  RecordDocumentInput,
} from "./modules/einvoice/service.js";
import type { MedusaFulfillment, MedusaOrderChange } from "./mapping/shipment.js";
import type { MedusaOrderForInvoice } from "./mapping/order-to-commerce-invoice-input.js";

const fileStore = vi.hoisted(() => new Map<string, string>());
const fileSeq = vi.hoisted(() => ({ value: 0 }));

vi.mock("./storage.js", () => ({
  storeEinvoiceFiles: async (
    _container: unknown,
    input: { readonly xml: string; readonly pdfBytes?: Uint8Array | undefined },
  ) => {
    const id = `file_${++fileSeq.value}`;
    fileStore.set(id, input.xml);
    return { xmlFileId: id, pdfFileId: input.pdfBytes === undefined ? null : `${id}_pdf` };
  },
  deleteEinvoiceFiles: async () => undefined,
  fetchFileBytes: async (_container: unknown, fileId: string) => {
    const xml = fileStore.get(fileId);
    if (xml === undefined) throw new Error(`Missing mocked file ${fileId}`);
    return Buffer.from(xml, "utf-8");
  },
}));

import { issueInvoiceForFulfillment } from "./invoices/issue-invoice.js";
import { issueCreditNote, loadCreditBasis } from "./credit-notes/issue-credit-note.js";
import { planOrders } from "./dry-run/run.js";
import { checkPreflight, pluginMigrations } from "./dry-run/preflight.js";

interface HarnessOptions {
  readonly seller: MedusaSellerOptions;
  readonly basePdf?: (() => Uint8Array) | undefined;
  readonly order: MedusaOrderForInvoice;
  readonly taxRegions?: readonly unknown[];
}

function createHarness({ seller, basePdf, order, taxRegions = [] }: HarnessOptions) {
  const documents: EinvoiceDocumentRecord[] = [];
  const counters = new Map<string, number>();
  const refusals: unknown[] = [];
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  const eventBus = { emit: vi.fn(async () => undefined) };

  const einvoiceService = {
    options: {
      seller,
      payment: { means: "58" as const, iban: "BE68539007547034" },
      ...(basePdf === undefined ? {} : { standalone: { basePdf } }),
      now: () => new Date("2026-10-01T10:00:00Z"),
    },
    allocateNextNumber: async (series: string): Promise<number> => {
      const next = (counters.get(series) ?? 0) + 1;
      counters.set(series, next);
      return next;
    },
    listEinvoiceDocuments: async (filters: Record<string, unknown>) =>
      documents.filter((doc) =>
        Object.entries(filters).every(
          ([k, v]) => (doc as unknown as Record<string, unknown>)[k] === v,
        ),
      ),
    recordDocumentIfAbsent: async (input: RecordDocumentInput) => {
      const existing = documents.find(
        (d) => d.type === input.type && d.idempotency_key === input.idempotencyKey,
      );
      if (existing !== undefined) {
        return { document: existing, created: false };
      }
      const created: EinvoiceDocumentRecord = {
        id: `einvdoc_${documents.length + 1}`,
        type: input.type,
        order_id: input.orderId,
        idempotency_key: input.idempotencyKey,
        document_number: input.documentNumber,
        xml_file_id: input.xmlFileId,
        pdf_file_id: input.pdfFileId ?? null,
        notice: input.notice ?? null,
        covered_returns: input.coveredReturns ?? null,
        line_values: input.lineValues ?? null,
        includes_shipping: input.includesShipping ?? false,
        corrected_document_id: input.correctedDocumentId ?? null,
        vat_id_evidence: input.vatIdEvidence ?? null,
        tax_decisions: input.taxDecisions ?? null,
        price_notices: null,
        pdf_notice: input.pdfNotice ?? null,
      };
      documents.push(created);
      return { document: created, created: true };
    },
    recordRefusal: async (r: unknown) => {
      refusals.push(r);
      return { id: `einvref_${refusals.length}`, ...(r as object) };
    },
    clearRefusal: async () => undefined,
  } as unknown as EinvoiceModuleService;

  const fulfillments = (order.fulfillments ?? []) as readonly MedusaFulfillment[];
  const changes: MedusaOrderChange[] = fulfillments.map((f) => ({
    actions: (f.items ?? []).map((item) => ({
      action: "FULFILL_ITEM",
      reference_id: f.id,
      details: { reference_id: item.line_item_id, quantity: item.quantity },
    })),
  }));

  const graph = async ({ entity }: { entity: string }) => {
    if (entity === "order") return { data: [order] };
    if (entity === "order_change") return { data: changes };
    if (entity === "tax_region") return { data: taxRegions };
    return { data: [] };
  };

  const pgConnection = {
    raw: async () => ({ rows: pluginMigrations().map((name) => ({ name })) }),
  };

  const registry = new Map<unknown, unknown>([
    [EINVOICE_MODULE, einvoiceService],
    [ContainerRegistrationKeys.QUERY, { graph }],
    [ContainerRegistrationKeys.LOGGER, logger],
    [ContainerRegistrationKeys.PG_CONNECTION, pgConnection],
    [ContainerRegistrationKeys.CONFIG_MODULE, {}],
    [Modules.EVENT_BUS, eventBus],
  ]);

  const container = {
    resolve: (key: unknown) => registry.get(key),
  } as unknown as MedusaContainer;

  return { container, einvoiceService, documents, refusals, logger, eventBus };
}

const BENELUX_SCENARIOS: readonly {
  readonly code: "BE" | "NL";
  readonly seller: MedusaSellerOptions;
  readonly order: MedusaOrderForInvoice;
  readonly taxRate: number;
  readonly expectedTotal: string;
}[] = [
  {
    code: "BE",
    taxRate: 21,
    expectedTotal: "1210.00",
    seller: {
      name: "Voorbeeld BV",
      countryCode: "BE",
      addressLine1: "Wetstraat 1",
      city: "Brussel",
      postCode: "1000",
      vatIdentifier: "BE0200065765",
      legalRegistrationIdentifier: "0200065765",
      legalRegistrationIdentifierScheme: "0208",
      electronicAddress: "0200065765",
      electronicAddressScheme: "0208",
      vatArea: "EU",
    },
    order: {
      id: "order_be_1",
      display_id: 401,
      email: "klant@belgie.example",
      currency_code: "eur",
      customer: {
        company_name: "Klant NV",
        email: "klant@belgie.example",
        metadata: { peppol_id: "0208:0123456749", vat_id: "BE0123456749" },
      },
      billing_address: {
        country_code: "be",
        city: "Antwerpen",
        postal_code: "2000",
        address_1: "Meir 10",
        company: "Klant NV",
      },
      shipping_address: null,
      items: [
        {
          id: "item_be_1",
          title: "Adviesdiensten",
          unit_price: 500,
          is_tax_inclusive: false,
          tax_lines: [{ rate: 21 }],
          detail: { quantity: 2 },
          total: 1210,
          tax_total: 210,
          requires_shipping: false,
        },
      ],
      fulfillments: [
        {
          id: "ful_be_1",
          created_at: "2026-10-01T09:00:00Z",
          items: [{ line_item_id: "item_be_1", quantity: 2 }],
        },
      ],
      total: 1210,
      tax_total: 210,
    },
  },
  {
    code: "NL",
    taxRate: 21,
    expectedTotal: "1815.00",
    seller: {
      name: "Voorbeeld B.V.",
      countryCode: "NL",
      addressLine1: "Damrak 1",
      city: "Amsterdam",
      postCode: "1012 LG",
      vatIdentifier: "NL123456782B01",
      legalRegistrationIdentifier: "12345678",
      legalRegistrationIdentifierScheme: "0106",
      electronicAddress: "12345678",
      electronicAddressScheme: "0106",
      vatArea: "EU",
    },
    order: {
      id: "order_nl_1",
      display_id: 501,
      email: "koper@nederland.example",
      currency_code: "eur",
      customer: {
        company_name: "Koper B.V.",
        email: "koper@nederland.example",
        metadata: { peppol_id: "0106:87654321", vat_id: "NL800000006B01" },
      },
      billing_address: {
        country_code: "nl",
        city: "Utrecht",
        postal_code: "3511 AB",
        address_1: "Oudegracht 5",
        company: "Koper B.V.",
      },
      shipping_address: null,
      items: [
        {
          id: "item_nl_1",
          title: "Consultancy",
          unit_price: 500,
          is_tax_inclusive: false,
          tax_lines: [{ rate: 21 }],
          detail: { quantity: 3 },
          total: 1815,
          tax_total: 315,
          requires_shipping: false,
        },
      ],
      fulfillments: [
        {
          id: "ful_nl_1",
          created_at: "2026-10-01T09:00:00Z",
          items: [{ line_item_id: "item_nl_1", quantity: 3 }],
        },
      ],
      total: 1815,
      tax_total: 315,
    },
  },
];

describe("Benelux sellers (BE, NL) end-to-end in @normwerk/einvoice-medusa", () => {
  beforeEach(() => {
    fileStore.clear();
    fileSeq.value = 0;
  });

  for (const scenario of BENELUX_SCENARIOS) {
    it(`${scenario.code}: issues Peppol BIS UBL invoice (skipping PDF/A), full UBL credit note via loadCreditBasis, and passes dry-run + preflight`, async () => {
      const basePdf = vi.fn(() => new Uint8Array([1, 2, 3]));
      const { container, einvoiceService, documents } = createHarness({
        seller: scenario.seller,
        basePdf,
        order: scenario.order,
        taxRegions: [
          {
            country_code: scenario.code.toLowerCase(),
            province_code: null,
            tax_rates: [{ rate: scenario.taxRate }],
          },
        ],
      });

      const fulfillmentId = scenario.order.fulfillments?.[0]?.id as string;

      const preflight = await checkPreflight(container, process.cwd());
      expect(preflight.find((c) => c.check === "tax-rates")).toEqual({
        check: "tax-rates",
        status: "pass",
        sellerCountry: scenario.code,
        withoutVat: [],
      });

      const planned = await planOrders(
        container,
        { kind: "orders", ids: [scenario.order.id] },
        { issuedDocuments: true },
      );
      expect(planned.assessments).toHaveLength(1);
      expect(planned.assessments[0]?.outcome).toMatchObject({
        class: "would-issue",
        profile: "PEPPOL_BIS",
      });
      const dryRunXml = planned.xml.get(fulfillmentId);
      expect(dryRunXml).toContain("<Invoice ");
      expect(dryRunXml).toContain("urn:fdc:peppol.eu:2017:poacc:billing:3.0");

      const invoiceOutcome = await issueInvoiceForFulfillment(container, {
        orderId: scenario.order.id,
        fulfillmentId,
      });
      expect(invoiceOutcome).toEqual({
        kind: "issued",
        documentNumber: "RE-2026-0001",
        notice: null,
      });
      expect(basePdf).not.toHaveBeenCalled();
      expect(documents).toHaveLength(1);
      const invoiceDoc = documents[0];
      if (!invoiceDoc) {
        throw new Error("Expected an issued invoice document");
      }
      expect(invoiceDoc.pdf_file_id).toBeNull();
      const invoiceXml = fileStore.get(invoiceDoc.xml_file_id);
      if (!invoiceXml) {
        throw new Error("Expected stored invoice XML");
      }
      expect(invoiceXml).toContain("<Invoice ");
      expect(invoiceXml).toContain("<cbc:ID>RE-2026-0001</cbc:ID>");

      const basis = await loadCreditBasis(container, einvoiceService, invoiceDoc);
      expect(basis.invoiceTotal).toBe(scenario.expectedTotal);
      expect(basis.invoiceIssueDate).toBe("2026-10-01");

      const creditOutcome = await issueCreditNote({
        container,
        einvoiceService,
        order: scenario.order,
        basis,
        scope: { kind: "full" },
        idempotencyKey: `refund_${scenario.code}_1`,
        reason: "refund",
        trigger: { event: "payment.refunded", paymentId: `pay_${scenario.code}_1` },
      });
      expect(creditOutcome).toEqual({ kind: "issued", documentNumber: "GS-2026-0001" });
      expect(basePdf).not.toHaveBeenCalled();
      expect(documents).toHaveLength(2);
      const creditDoc = documents[1];
      if (!creditDoc) {
        throw new Error("Expected an issued credit note document");
      }
      expect(creditDoc.pdf_file_id).toBeNull();
      const creditXml = fileStore.get(creditDoc.xml_file_id);
      if (!creditXml) {
        throw new Error("Expected stored credit note XML");
      }
      expect(creditXml).toContain("<CreditNote ");
      expect(creditXml).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    });
  }
});
