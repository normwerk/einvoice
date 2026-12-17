import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type {
  DeliveryError as DeliveryErrorType,
  DeliveryReceipt,
  MockDeliveryProvider as MockDeliveryProviderType,
} from "@normwerk/einvoice-delivery-peppol" with {
  "resolution-mode": "import",
};
import { EINVOICE_MODULE } from "./modules/einvoice/index.js";
import type EinvoiceModuleService from "./modules/einvoice/service.js";
import type { MedusaFulfillment, MedusaOrderChange } from "./mapping/shipment.js";
import { issueInvoiceForFulfillment } from "./invoices/issue-invoice.js";
import { issueCreditNote, type CreditBasis } from "./credit-notes/issue-credit-note.js";
import {
  extractDeliveryDateFromXml,
  extractGrandTotalFromXml,
  extractGrossByRateFromXml,
  extractIssueDateFromXml,
} from "./mapping/credit-note.js";
import type { MedusaOrderForInvoice } from "./mapping/order-to-commerce-invoice-input.js";

const mocks = vi.hoisted(() => ({
  storeEinvoiceFiles: vi.fn<
    (
      _c: unknown,
      input: { readonly xml: string },
    ) => Promise<{
      xmlFileId: string;
      pdfFileId: string | null;
    }>
  >(async () => ({
    xmlFileId: "file_xml",
    pdfFileId: null,
  })),
  deleteEinvoiceFiles: vi.fn(async () => undefined),
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  eventBus: { emit: vi.fn(async () => undefined) },
}));

vi.mock("./storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./storage.js")>()),
  storeEinvoiceFiles: mocks.storeEinvoiceFiles,
  deleteEinvoiceFiles: mocks.deleteEinvoiceFiles,
}));

const SELLER = {
  name: "Musterfirma GmbH",
  countryCode: "DE" as const,
  addressLine1: "Musterstraße 1",
  city: "Berlin",
  postCode: "10115",
  vatIdentifier: "DE123456789",
  electronicAddress: "DE123456789",
  electronicAddressScheme: "9930" as const,
  contact: {
    name: "Rechnungsstelle",
    telephone: "+49 30 1234567",
    email: "invoicing@musterfirma.example",
  },
};

const PAYMENT = { means: "58" as const, iban: "DE89370400440532013000" };

const ORDER_BE_PEPPOL = {
  id: "order_peppol_01",
  display_id: 101,
  email: "buyer@example.be",
  currency_code: "eur",
  customer: {
    company_name: "Belgian Buyer NV",
    email: "buyer@example.be",
    metadata: {
      peppol_id: "0208:0123456789",
      vat_id: "BE0123456789",
    },
  },
  billing_address: {
    country_code: "be",
    city: "Brussels",
    postal_code: "1000",
    address_1: "Wetstraat 1",
    company: "Belgian Buyer NV",
  },
  shipping_address: {
    country_code: "be",
    city: "Brussels",
    postal_code: "1000",
    address_1: "Wetstraat 1",
    company: "Belgian Buyer NV",
  },
  items: [
    {
      id: "item_01",
      title: "Widget",
      variant_sku: "WID-1",
      unit_price: 100,
      is_tax_inclusive: false,
      tax_lines: [{ rate: 0 }],
      detail: { quantity: 1 },
      total: 100,
      tax_total: 0,
    },
  ],
  fulfillments: [
    {
      id: "ful_peppol_01",
      created_at: "2026-12-17T09:00:00Z",
      items: [{ line_item_id: "item_01", quantity: 1 }],
    },
  ],
  total: 100,
  tax_total: 0,
};

function makeService(options: Record<string, unknown> = {}) {
  let counter = 1;
  return {
    options: {
      seller: SELLER,
      payment: PAYMENT,
      vatIdVerifier: {
        verify: vi.fn(async (vatId: string) => ({
          vatId,
          status: "valid" as const,
          checkedAt: "2026-12-17",
          consultationNumber: "WAPIAAAAW1",
        })),
      },
      now: () => new Date("2026-12-17T10:00:00Z"),
      ...options,
    },
    listEinvoiceDocuments: vi.fn(async () => []),
    allocateNextNumber: vi.fn(async () => counter++),
    recordDocumentIfAbsent: vi.fn(async (input: Record<string, unknown>) => ({
      document: {
        id: "einvdoc_peppol_01",
        type: input["type"],
        order_id: input["orderId"],
        idempotency_key: input["idempotencyKey"],
        document_number: input["documentNumber"],
        xml_file_id: input["xmlFileId"],
        pdf_file_id: input["pdfFileId"] ?? null,
      },
      created: true,
    })),
    clearRefusal: vi.fn(async () => undefined),
    recordRefusal: vi.fn(async (input: { code: string }) => ({ id: "ref_1", code: input.code })),
    setDeliveryStatus: vi.fn(async () => undefined),
  } as unknown as EinvoiceModuleService;
}

function makeContainer(
  einvoiceService: EinvoiceModuleService,
  order: unknown = ORDER_BE_PEPPOL,
): MedusaContainer {
  const fulfillments = (order as { fulfillments?: readonly MedusaFulfillment[] }).fulfillments;
  const changes: MedusaOrderChange[] = (fulfillments ?? []).map((fulfillment) => ({
    actions: (fulfillment.items ?? []).map((item) => ({
      action: "FULFILL_ITEM",
      reference_id: fulfillment.id,
      details: { reference_id: item.line_item_id, quantity: item.quantity },
    })),
  }));
  const graph = vi.fn(async ({ entity }: { entity: string }) => ({
    data: entity === "order" ? [order] : entity === "order_change" ? changes : [],
  }));
  const registry = new Map<unknown, unknown>([
    [EINVOICE_MODULE, einvoiceService],
    [ContainerRegistrationKeys.QUERY, { graph }],
    [ContainerRegistrationKeys.LOGGER, mocks.logger],
    [Modules.EVENT_BUS, mocks.eventBus],
  ]);
  return { resolve: (key: unknown) => registry.get(key) } as unknown as MedusaContainer;
}

describe("Peppol delivery in einvoice-medusa", () => {
  let MockDeliveryProvider: typeof MockDeliveryProviderType;
  let DeliveryError: typeof DeliveryErrorType;

  beforeAll(async () => {
    const mod = await import("@normwerk/einvoice-delivery-peppol");
    MockDeliveryProvider = mod.MockDeliveryProvider;
    DeliveryError = mod.DeliveryError;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.storeEinvoiceFiles.mockResolvedValue({ xmlFileId: "file_xml", pdfFileId: null });
  });

  it("is disabled by default (provider omitted or enabled !== true)", async () => {
    const provider = new MockDeliveryProvider();

    const omittedService = makeService();
    const omittedOutcome = await issueInvoiceForFulfillment(makeContainer(omittedService), {
      orderId: "order_peppol_01",
      fulfillmentId: "ful_peppol_01",
    });
    expect(omittedOutcome).toMatchObject({ kind: "issued" });
    expect(omittedService.setDeliveryStatus).not.toHaveBeenCalled();

    const disabledService = makeService({ delivery: { enabled: false, provider } });
    const disabledOutcome = await issueInvoiceForFulfillment(makeContainer(disabledService), {
      orderId: "order_peppol_01",
      fulfillmentId: "ful_peppol_01",
    });
    expect(disabledOutcome).toMatchObject({ kind: "issued" });
    expect(provider.sendCalls).toHaveLength(0);
    expect(disabledService.setDeliveryStatus).not.toHaveBeenCalled();

    // Even when PEPPOL_BIS is serialized as UBL, no delivery happens while disabled
    const storedXml = mocks.storeEinvoiceFiles.mock.calls[0]?.[1]?.xml ?? "";
    expect(storedXml).toContain("<Invoice ");
    expect(storedXml).toContain("urn:fdc:peppol.eu:2017:poacc:billing:3.0");
  });

  it("does not deliver via Peppol when recipient only has an email (EM) address", async () => {
    const provider = new MockDeliveryProvider();
    const service = makeService({ delivery: { enabled: true, provider } });
    const orderWithoutPeppolEas = {
      ...ORDER_BE_PEPPOL,
      customer: {
        company_name: "Belgian Buyer NV",
        email: "buyer@example.be",
        metadata: { vat_id: "BE0123456789" },
      },
    };

    const outcome = await issueInvoiceForFulfillment(
      makeContainer(service, orderWithoutPeppolEas),
      {
        orderId: "order_peppol_01",
        fulfillmentId: "ful_peppol_01",
      },
    );

    expect(outcome).toMatchObject({ kind: "issued" });
    expect(provider.sendCalls).toHaveLength(0);
    expect(service.setDeliveryStatus).not.toHaveBeenCalled();
  });

  it("persists the UBL invoice first, sends via DeliveryProvider, and records delivered status", async () => {
    const callOrder: string[] = [];
    const provider = new MockDeliveryProvider({
      onSend: async (): Promise<DeliveryReceipt> => {
        callOrder.push("provider.send");
        return {
          transmissionId: "tx-delivered-1",
          channel: "peppol",
          status: "delivered",
        };
      },
    });
    const service = makeService({ delivery: { enabled: true, provider } });
    const origRecord = service.recordDocumentIfAbsent;
    service.recordDocumentIfAbsent = vi.fn(async (input) => {
      callOrder.push("recordDocumentIfAbsent");
      return origRecord(input);
    });

    const outcome = await issueInvoiceForFulfillment(makeContainer(service), {
      orderId: "order_peppol_01",
      fulfillmentId: "ful_peppol_01",
    });

    expect(outcome).toMatchObject({ kind: "issued" });
    expect(callOrder).toEqual(["recordDocumentIfAbsent", "provider.send"]);
    expect(provider.sendCalls[0]).toMatchObject({
      sender: { scheme: "9930", id: "DE123456789" },
      recipient: { scheme: "0208", id: "0123456789" },
      documentKind: "invoice",
      documentNumber: "RE-2026-0001",
    });
    expect(service.setDeliveryStatus).toHaveBeenCalledWith("einvdoc_peppol_01", {
      status: "delivered",
      transmissionId: "tx-delivered-1",
      provider: "mock",
      error: null,
    });
    expect(mocks.eventBus.emit).toHaveBeenCalledWith({
      name: "einvoice.document_delivery_recorded",
      data: {
        schema_version: 1,
        id: "einvdoc_peppol_01",
        order_id: "order_peppol_01",
        type: "invoice",
        document_number: "RE-2026-0001",
        provider: "mock",
        status: "delivered",
        transmission_id: "tx-delivered-1",
      },
    });
  });

  it("records pending status when the AP queues transmission asynchronously", async () => {
    const provider = new MockDeliveryProvider({
      onSend: async () => ({
        transmissionId: "tx-pending-1",
        channel: "peppol",
        status: "pending",
      }),
    });
    const service = makeService({ delivery: { enabled: true, provider } });

    const outcome = await issueInvoiceForFulfillment(makeContainer(service), {
      orderId: "order_peppol_01",
      fulfillmentId: "ful_peppol_01",
    });

    expect(outcome).toMatchObject({ kind: "issued" });
    expect(service.setDeliveryStatus).toHaveBeenCalledWith("einvdoc_peppol_01", {
      status: "pending",
      transmissionId: "tx-pending-1",
      provider: "mock",
      error: null,
    });
  });

  it("records not-on-peppol without sending or falling back to email", async () => {
    const provider = new MockDeliveryProvider({
      participants: { "0208:0123456789": { registered: false } },
    });
    const service = makeService({ delivery: { enabled: true, provider } });

    const outcome = await issueInvoiceForFulfillment(makeContainer(service), {
      orderId: "order_peppol_01",
      fulfillmentId: "ful_peppol_01",
    });

    expect(outcome).toMatchObject({ kind: "issued" });
    expect(service.setDeliveryStatus).toHaveBeenCalledWith("einvdoc_peppol_01", {
      status: "not-on-peppol",
      transmissionId: null,
      provider: "mock",
      error: null,
    });
    expect(mocks.eventBus.emit).toHaveBeenCalledWith({
      name: "einvoice.document_delivery_recorded",
      data: expect.objectContaining({
        status: "not-on-peppol",
      }),
    });
  });

  it("records failed status on DeliveryError while keeping the issued invoice stored", async () => {
    const provider = new MockDeliveryProvider({
      onSend: async () => {
        throw new DeliveryError("PEPPOL_PROVIDER_UNAVAILABLE", "AP unavailable (503)", {
          retryable: true,
          httpStatus: 503,
        });
      },
    });
    const service = makeService({ delivery: { enabled: true, provider } });

    const outcome = await issueInvoiceForFulfillment(makeContainer(service), {
      orderId: "order_peppol_01",
      fulfillmentId: "ful_peppol_01",
    });

    expect(outcome).toMatchObject({ kind: "issued", documentNumber: "RE-2026-0001" });
    expect(mocks.deleteEinvoiceFiles).not.toHaveBeenCalled();
    expect(service.setDeliveryStatus).toHaveBeenCalledWith("einvdoc_peppol_01", {
      status: "failed",
      transmissionId: null,
      provider: "mock",
      error: {
        code: "PEPPOL_PROVIDER_UNAVAILABLE",
        message: "AP unavailable (503)",
        docsUrl: "https://normwerk.dev/einvoice/docs/errors#peppol-provider-unavailable",
      },
    });
    expect(mocks.eventBus.emit).toHaveBeenCalledWith({
      name: "einvoice.document_delivery_recorded",
      data: expect.objectContaining({
        status: "failed",
        error_code: "PEPPOL_PROVIDER_UNAVAILABLE",
      }),
    });
  });

  it("serializes UBL CreditNote and delivers it via Peppol when enabled", async () => {
    const provider = new MockDeliveryProvider();
    const service = makeService({ delivery: { enabled: true, provider } });
    const basis: CreditBasis = {
      invoice: {
        id: "einvdoc_orig",
        type: "invoice",
        order_id: "order_peppol_01",
        idempotency_key: "ful_peppol_01",
        document_number: "RE-2026-0001",
        xml_file_id: "file_orig",
        pdf_file_id: null,
        notice: null,
        covered_returns: null,
        line_values: [],
        includes_shipping: false,
        corrected_document_id: null,
        vat_id_evidence: { vatId: "BE0123456789", status: "valid", checkedAt: "2026-12-17" },
        tax_decisions: [
          {
            ruleId: "tax-semantics#3",
            categoryCode: "K",
            reasoning: "Intra-EU supply",
            scope: { kind: "document" },
          },
        ],
        price_notices: null,
        pdf_notice: null,
      },
      invoiceIssueDate: "2026-12-17",
      invoiceDeliveryDate: "2026-12-17",
      invoiceTotal: "100.00",
      creditedTotals: [],
      overpaid: "0.00",
      uncreditedByRate: [{ rate: "0", gross: "100.00" }],
      coveredReturns: [],
      invoicedLines: [],
    };

    const outcome = await issueCreditNote({
      container: makeContainer(service),
      einvoiceService: service,
      order: ORDER_BE_PEPPOL as unknown as MedusaOrderForInvoice,
      basis,
      scope: { kind: "full" },
      idempotencyKey: "refund_peppol_01",
      reason: "refund",
      trigger: { event: "payment.refunded", paymentId: "pay_1" },
    });

    expect(outcome).toMatchObject({ kind: "issued", documentNumber: "GS-2026-0001" });
    const storedXml = mocks.storeEinvoiceFiles.mock.calls[0]?.[1]?.xml ?? "";
    expect(storedXml).toContain("<CreditNote ");
    expect(extractIssueDateFromXml(storedXml)).toBe("2026-12-17");
    expect(extractDeliveryDateFromXml(storedXml)).toBe("2026-12-17");
    expect(extractGrandTotalFromXml(storedXml)).toBe("100.00");
    expect(extractGrossByRateFromXml(storedXml)).toEqual([{ rate: "0", gross: "100.00" }]);
    expect(provider.sendCalls).toHaveLength(1);
    expect(provider.sendCalls[0]?.documentKind).toBe("credit-note");
  });
});
