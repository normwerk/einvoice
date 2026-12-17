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
      payment: { means: "58" as const, iban: "NO9386011117947" },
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

const NORDIC_SCENARIOS: readonly {
  readonly code: "NO" | "DK" | "SE";
  readonly seller: MedusaSellerOptions;
  readonly order: MedusaOrderForInvoice;
  readonly taxRate: number;
  readonly expectedTotal: string;
}[] = [
  {
    code: "NO",
    taxRate: 25,
    expectedTotal: "1250.00",
    seller: {
      name: "Eksempel AS",
      countryCode: "NO",
      addressLine1: "Storgata 1",
      city: "Oslo",
      postCode: "0150",
      vatIdentifier: "NO987654325MVA",
      legalRegistrationIdentifier: "987654325",
      legalRegistrationIdentifierScheme: "0192",
      additionalLegalInformation: "Foretaksregisteret",
      electronicAddress: "987654325",
      electronicAddressScheme: "0192",
      vatArea: "non-EU",
    },
    order: {
      id: "order_no_1",
      display_id: 101,
      email: "kunde@norge.example",
      currency_code: "nok",
      customer: {
        company_name: "Norsk Kunde AS",
        email: "kunde@norge.example",
        metadata: { peppol_id: "0192:974760673", vat_id: "NO974760673MVA" },
      },
      billing_address: {
        country_code: "no",
        city: "Bergen",
        postal_code: "5003",
        address_1: "Bryggen 2",
        company: "Norsk Kunde AS",
      },
      shipping_address: null,
      items: [
        {
          id: "item_no_1",
          title: "Konsulenttjeneste",
          unit_price: 500,
          is_tax_inclusive: false,
          tax_lines: [{ rate: 25 }],
          detail: { quantity: 2 },
          total: 1250,
          tax_total: 250,
          requires_shipping: false,
        },
      ],
      fulfillments: [
        {
          id: "ful_no_1",
          created_at: "2026-10-01T09:00:00Z",
          items: [{ line_item_id: "item_no_1", quantity: 2 }],
        },
      ],
      total: 1250,
      tax_total: 250,
    },
  },
  {
    code: "DK",
    taxRate: 25,
    expectedTotal: "1500.00",
    seller: {
      name: "Eksempel ApS",
      countryCode: "DK",
      addressLine1: "Strøget 1",
      city: "København K",
      postCode: "1050",
      vatIdentifier: "DK12345674",
      legalRegistrationIdentifier: "12345674",
      legalRegistrationIdentifierScheme: "0184",
      electronicAddress: "12345674",
      electronicAddressScheme: "0184",
      vatArea: "EU",
    },
    order: {
      id: "order_dk_1",
      display_id: 201,
      email: "kunde@danmark.example",
      currency_code: "dkk",
      customer: {
        company_name: "Kunde ApS",
        email: "kunde@danmark.example",
        metadata: { peppol_id: "0088:5790000000012", vat_id: "DK10000009" },
      },
      billing_address: {
        country_code: "dk",
        city: "Aarhus C",
        postal_code: "8000",
        address_1: "Søndergade 10",
        company: "Kunde ApS",
      },
      shipping_address: null,
      items: [
        {
          id: "item_dk_1",
          title: "Rådgivning",
          unit_price: 400,
          is_tax_inclusive: false,
          tax_lines: [{ rate: 25 }],
          detail: { quantity: 3 },
          total: 1500,
          tax_total: 300,
          requires_shipping: false,
        },
      ],
      fulfillments: [
        {
          id: "ful_dk_1",
          created_at: "2026-10-01T09:00:00Z",
          items: [{ line_item_id: "item_dk_1", quantity: 3 }],
        },
      ],
      total: 1500,
      tax_total: 300,
    },
  },
  {
    code: "SE",
    taxRate: 25,
    expectedTotal: "2500.00",
    seller: {
      name: "Exempel AB",
      countryCode: "SE",
      addressLine1: "Kungsgatan 1",
      city: "Stockholm",
      postCode: "11143",
      vatIdentifier: "SE556000000101",
      taxRegistrationIdentifier: "Godkänd för F-skatt",
      legalRegistrationIdentifier: "5560000001",
      legalRegistrationIdentifierScheme: "0007",
      electronicAddress: "5560000001",
      electronicAddressScheme: "0007",
      vatArea: "EU",
    },
    order: {
      id: "order_se_1",
      display_id: 301,
      email: "kund@sverige.example",
      currency_code: "sek",
      customer: {
        company_name: "Kund AB",
        email: "kund@sverige.example",
        metadata: { peppol_id: "0007:5560000019", vat_id: "SE556000001901" },
      },
      billing_address: {
        country_code: "se",
        city: "Göteborg",
        postal_code: "41101",
        address_1: "Avenyn 5",
        company: "Kund AB",
      },
      shipping_address: null,
      items: [
        {
          id: "item_se_1",
          title: "Konsultation",
          unit_price: 1000,
          is_tax_inclusive: false,
          tax_lines: [{ rate: 25 }],
          detail: { quantity: 2 },
          total: 2500,
          tax_total: 500,
          requires_shipping: false,
        },
      ],
      fulfillments: [
        {
          id: "ful_se_1",
          created_at: "2026-10-01T09:00:00Z",
          items: [{ line_item_id: "item_se_1", quantity: 2 }],
        },
      ],
      total: 2500,
      tax_total: 500,
    },
  },
];

describe("Nordic sellers (NO, DK, SE) end-to-end in @normwerk/einvoice-medusa (T-220)", () => {
  beforeEach(() => {
    fileStore.clear();
    fileSeq.value = 0;
  });

  for (const scenario of NORDIC_SCENARIOS) {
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

      // 1. Dry run before issuing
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

      // 2. Issue UBL invoice (basePdf must NOT be called for UBL)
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
      if (scenario.code === "SE") {
        expect(invoiceXml).toContain("<cbc:CompanyID>Godkänd för F-skatt</cbc:CompanyID>");
      }
      if (scenario.code === "NO") {
        expect(invoiceXml).toContain(
          "<cbc:CompanyLegalForm>Foretaksregisteret</cbc:CompanyLegalForm>",
        );
      }

      // 3. Load credit basis from UBL XML and issue UBL credit note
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
