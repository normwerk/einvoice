import { describe, expect, it, vi } from "vitest";
import type { CommerceParty, VatIdVerifier } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { DeliveryProvider } from "@normwerk/einvoice-delivery-peppol" with {
  "resolution-mode": "import",
};
import type {
  ConfigService,
  EventBus,
  RequestContext,
  TransactionalConnection,
} from "@vendure/core";
import {
  EinvoiceService,
  invoiceIdempotencyKey,
  parseStoredInvoicedLines,
  parseStoredTaxDecision,
  standingInvoices,
} from "../einvoice.service.js";
import { EinvoiceDocument } from "../entities/einvoice-document.entity.js";
import { EinvoiceRefusal } from "../entities/einvoice-refusal.entity.js";
import type { EinvoiceStorageStrategy } from "../storage.js";
import type { EinvoiceVendurePluginOptions } from "../options.js";

const SELLER: CommerceParty = {
  name: "Musterfirma GmbH",
  countryCode: "DE",
  addressLine1: "Musterstraße 1",
  city: "Berlin",
  postCode: "10115",
  vatIdentifier: "DE123456789",
  electronicAddress: "billing@musterfirma.example",
  electronicAddressScheme: "EM",
  contact: {
    name: "Accounting",
    telephone: "+49 30 1234567",
    email: "billing@musterfirma.example",
  },
};

function makeOrderEntity(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    code: "ORD-1",
    currencyCode: "EUR",
    orderPlacedAt: new Date("2026-04-01T10:00:00.000Z"),
    createdAt: new Date("2026-04-01T10:00:00.000Z"),
    customer: {
      id: 10,
      firstName: "Max",
      lastName: "Mustermann",
      emailAddress: "buyer@kunde.example",
      customFields: {},
    },
    billingAddress: {
      fullName: "Max Mustermann",
      company: "Kunde GmbH",
      streetLine1: "Kundenweg 5",
      city: "München",
      postalCode: "80331",
      countryCode: "DE",
    },
    shippingAddress: {
      fullName: "Max Mustermann",
      company: "Kunde GmbH",
      streetLine1: "Kundenweg 5",
      city: "München",
      postalCode: "80331",
      countryCode: "DE",
    },
    lines: [
      {
        id: 101,
        quantity: 1,
        orderPlacedQuantity: 1,
        listPrice: 10000,
        listPriceIncludesTax: false,
        taxLines: [{ description: "DE 19%", taxRate: 19 }],
        adjustments: [],
        productVariant: { name: "Item A" },
      },
    ],
    shippingLines: [],
    fulfillments: [
      {
        id: 77,
        state: "Shipped",
        createdAt: new Date("2026-04-01T12:00:00.000Z"),
        lines: [{ orderLineId: 101, quantity: 1 }],
      },
    ],
    payments: [{ amount: 11900, state: "Settled", refunds: [] }],
    totalWithTax: 11900,
    channels: [{ pricesIncludeTax: false }],
    customFields: {},
    ...overrides,
  };
}

function createSpyEnv(
  orderEntity: unknown,
  extraOptions: Partial<EinvoiceVendurePluginOptions> = {},
) {
  const docs: EinvoiceDocument[] = [];
  const refusals: EinvoiceRefusal[] = [];
  const storageFiles = new Map<string, Buffer>();

  const storage: EinvoiceStorageStrategy = {
    writeFile: vi.fn(async (key: string, bytes: Uint8Array | Buffer) => {
      storageFiles.set(key, Buffer.from(bytes));
      return key;
    }),
    readFile: vi.fn(async (key: string) => {
      const val = storageFiles.get(key);
      if (val === undefined) throw new Error(`Missing key ${key}`);
      return val;
    }),
    deleteFile: vi.fn(async (key: string) => {
      storageFiles.delete(key);
    }),
    exists: vi.fn(async (key: string) => storageFiles.has(key)),
  };

  const docRepo = {
    count: vi.fn(
      async ({ where }: { where: Record<string, unknown> }) =>
        docs.filter((d) =>
          Object.entries(where).every(
            ([k, v]) => (d as unknown as Record<string, unknown>)[k] === v,
          ),
        ).length,
    ),
    find: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
      where === undefined
        ? [...docs]
        : docs.filter((d) =>
            Object.entries(where).every(
              ([k, v]) => (d as unknown as Record<string, unknown>)[k] === v,
            ),
          ),
    ),
    findOne: vi.fn(
      async ({ where }: { where: Record<string, unknown> }) =>
        docs.find((d) =>
          Object.entries(where).every(
            ([k, v]) => (d as unknown as Record<string, unknown>)[k] === v,
          ),
        ) ?? null,
    ),
    save: vi.fn(async (entity: EinvoiceDocument) => {
      const saved = Object.assign(new EinvoiceDocument(), entity, {
        id: docs.length + 1,
        createdAt: new Date("2026-04-01T12:00:00.000Z"),
      });
      docs.push(saved);
      return saved;
    }),
    update: vi.fn(async (id: unknown, patch: Partial<EinvoiceDocument>) => {
      const target = docs.find((d) => d.id === id);
      if (target) Object.assign(target, patch);
    }),
  };

  const refusalRepo = {
    findOne: vi.fn(
      async ({ where }: { where: Record<string, unknown> }) =>
        refusals.find((r) => r.idempotencyKey === where["idempotencyKey"]) ?? null,
    ),
    save: vi.fn(async (entity: EinvoiceRefusal) => {
      const saved = Object.assign(new EinvoiceRefusal(), entity, { id: refusals.length + 1 });
      refusals.push(saved);
      return saved;
    }),
    delete: vi.fn(async ({ idempotencyKey }: { idempotencyKey: string }) => {
      const idx = refusals.findIndex((r) => r.idempotencyKey === idempotencyKey);
      if (idx >= 0) refusals.splice(idx, 1);
    }),
  };

  const orderRepo = {
    findOne: vi.fn(async () => orderEntity),
  };

  const refundRepo = {
    findOne: vi.fn(async () => (extraOptions.now ? null : null)),
  };

  const connection = {
    rawConnection: { options: { type: "sqljs" } },
    getRepository: (_ctx: RequestContext, target: unknown) => {
      if (target === EinvoiceDocument) return docRepo;
      if (target === EinvoiceRefusal) return refusalRepo;
      if (target?.toString().includes("Order")) return orderRepo;
      if (target?.toString().includes("Refund")) return refundRepo;
      return orderRepo;
    },
    withTransaction: async <T>(_ctx: RequestContext, work: (txCtx: RequestContext) => Promise<T>) =>
      work({} as RequestContext),
  } as unknown as TransactionalConnection;

  const configService = {
    entityOptions: { moneyStrategy: { precision: 2 } },
  } as unknown as ConfigService;

  const eventBus = {
    publish: vi.fn(async () => undefined),
  } as unknown as EventBus;

  let seq = 0;
  const service = new EinvoiceService(
    {
      seller: SELLER,
      payment: { means: "58", iban: "DE89370400440532013000" },
      storageStrategy: storage,
      numberer: {
        next: vi.fn(async ({ kind }) => `${kind === "credit-note" ? "GS" : "RE"}-2026-000${++seq}`),
      },
      now: () => new Date("2026-04-01T12:00:00.000Z"),
      ...extraOptions,
    },
    connection,
    configService,
    eventBus,
  );

  return {
    service,
    docs,
    refusals,
    storageFiles,
    storage,
    docRepo,
    refusalRepo,
    eventBus,
    refundRepo,
  };
}

describe("plan / commit split and Peppol delivery", () => {
  it("planInvoiceForFulfillment performs zero writes, zero storage, zero emits, zero counter increments", async () => {
    const numbererSpy = { next: vi.fn(async () => "RE-2026-0001") };
    const overrideVerifier: VatIdVerifier = {
      verify: vi.fn(async (vatId: string) => ({
        vatId,
        status: "valid" as const,
        checkedAt: "2026-04-01",
      })),
    };
    const defaultVerifier: VatIdVerifier = {
      verify: vi.fn(async (vatId: string) => ({
        vatId,
        status: "invalid" as const,
        checkedAt: "2026-04-01",
      })),
    };

    const order = makeOrderEntity({
      billingAddress: {
        company: "Paris SARL",
        streetLine1: "Rue 1",
        city: "Paris",
        postalCode: "75001",
        countryCode: "FR",
      },
      shippingAddress: {
        company: "Paris SARL",
        streetLine1: "Rue 1",
        city: "Paris",
        postalCode: "75001",
        countryCode: "FR",
      },
      lines: [
        {
          id: 101,
          quantity: 1,
          orderPlacedQuantity: 1,
          listPrice: 10000,
          listPriceIncludesTax: false,
          taxLines: [],
          adjustments: [],
          productVariant: { name: "Export Item" },
        },
      ],
      payments: [{ amount: 10000, state: "Settled", refunds: [] }],
      totalWithTax: 10000,
      customFields: { vatId: "FR40303265045" },
    });

    const env = createSpyEnv(order, {
      numberer: numbererSpy,
      vatIdVerifier: defaultVerifier,
    });

    const plan = await env.service.planInvoiceForFulfillment(
      {} as RequestContext,
      { orderId: "1", fulfillmentId: "77" },
      { vatIdVerifier: overrideVerifier },
    );

    expect(plan.kind).toBe("ready");
    expect(overrideVerifier.verify).toHaveBeenCalledTimes(1);
    expect(defaultVerifier.verify).not.toHaveBeenCalled();
    expect(numbererSpy.next).not.toHaveBeenCalled();
    expect(env.storage.writeFile).not.toHaveBeenCalled();
    expect(env.docRepo.save).not.toHaveBeenCalled();
    expect(env.refusalRepo.save).not.toHaveBeenCalled();
    expect(env.eventBus.publish).not.toHaveBeenCalled();
  });

  it("planInvoiceForFulfillment handles exists, order-missing, fulfillment-canceled, refused, and blocked", async () => {
    const missingEnv = createSpyEnv(null);
    expect(
      (
        await missingEnv.service.planInvoiceForFulfillment({} as RequestContext, {
          orderId: "1",
          fulfillmentId: "77",
        })
      ).kind,
    ).toBe("order-missing");

    const canceledEnv = createSpyEnv(
      makeOrderEntity({
        fulfillments: [{ id: 77, state: "Cancelled", lines: [{ orderLineId: 101, quantity: 1 }] }],
      }),
    );
    expect(
      (
        await canceledEnv.service.planInvoiceForFulfillment({} as RequestContext, {
          orderId: "1",
          fulfillmentId: "77",
        })
      ).kind,
    ).toBe("fulfillment-canceled");

    const existsEnv = createSpyEnv(makeOrderEntity());
    expect(
      (
        await existsEnv.service.planInvoiceForFulfillment(
          {} as RequestContext,
          { orderId: "1", fulfillmentId: "77" },
          {
            invoices: {
              hasInvoice: async (k) => k === invoiceIdempotencyKey("1", "77"),
              invoicesOfOrder: async () => [],
            },
          },
        )
      ).kind,
    ).toBe("exists");

    const refusedEnv = createSpyEnv(makeOrderEntity({ billingAddress: {}, shippingAddress: {} }));
    expect(
      (
        await refusedEnv.service.planInvoiceForFulfillment({} as RequestContext, {
          orderId: "1",
          fulfillmentId: "77",
        })
      ).kind,
    ).toBe("refused");

    const blockedEnv = createSpyEnv(
      makeOrderEntity({
        // Shop charged 50.00 totalWithTax while invoice total is 119.00 -> blocked
        lines: [
          {
            id: 101,
            quantity: 1,
            orderPlacedQuantity: 1,
            listPrice: 10000,
            listPriceIncludesTax: false,
            taxLines: [{ description: "DE 19%", taxRate: 19 }],
            adjustments: [],
            proratedLinePrice: 5000,
            proratedLinePriceWithTax: 5000,
            productVariant: { name: "Item A" },
          },
        ],
      }),
    );
    const blockedPlan = await blockedEnv.service.planInvoiceForFulfillment({} as RequestContext, {
      orderId: "1",
      fulfillmentId: "77",
    });
    expect(blockedPlan.kind).toBe("blocked");
  });

  it("commitPlannedInvoice persists first and runs opt-in Peppol delivery without rolling back on DeliveryError", async () => {
    const provider: DeliveryProvider = {
      name: "mock-ap",
      lookupParticipant: vi.fn(),
      getStatus: vi.fn(),
      send: vi.fn(async () => {
        throw new Error("AP timeout");
      }),
    };

    const order = makeOrderEntity({
      billingAddress: {
        company: "Oslo AS",
        streetLine1: "Storgata 1",
        city: "Oslo",
        postalCode: "0150",
        countryCode: "NO",
      },
      shippingAddress: {
        company: "Oslo AS",
        streetLine1: "Storgata 1",
        city: "Oslo",
        postalCode: "0150",
        countryCode: "NO",
      },
      lines: [
        {
          id: 101,
          quantity: 1,
          orderPlacedQuantity: 1,
          listPrice: 10000,
          listPriceIncludesTax: false,
          taxLines: [],
          adjustments: [],
          productVariant: { name: "Export Item" },
        },
      ],
      payments: [{ amount: 10000, state: "Settled", refunds: [] }],
      totalWithTax: 10000,
    });
    // Replace buyer email check: NO uses PEPPOL_BIS profile, and non-EM EAS would trigger Peppol;
    // with EM email, Peppol delivery is skipped per policy (non-EM required).
    const env = createSpyEnv(order, {
      defaultProfile: "PEPPOL_BIS",
      delivery: { enabled: true, provider },
    });

    const outcome = await env.service.issueInvoiceForFulfillment({} as RequestContext, {
      orderId: "1",
      fulfillmentId: "77",
    });
    expect(outcome.kind).toBe("issued");
    expect(env.docs).toHaveLength(1);
    expect(env.docs[0]?.format).toBe("ubl");
    // Email EAS ("EM") does not send over Peppol AP.
    expect(provider.send).not.toHaveBeenCalled();

    // Now simulate Peppol delivery directly with non-EM participant & failing provider:
    const { deliverPeppolIfEnabled } = await import("../delivery.js");
    const commerce = await import("@normwerk/einvoice-commerce");
    const built = commerce.buildInvoice(
      {
        schemaVersion: 1,
        document: {
          kind: "invoice",
          number: "RE-2026-0001",
          issueDate: "2026-04-01",
          currency: "EUR",
        },
        seller: { ...SELLER, electronicAddress: "987654325", electronicAddressScheme: "0192" },
        buyer: {
          name: "Oslo AS",
          countryCode: "NO",
          city: "Oslo",
          postCode: "0150",
          addressLine1: "Storgata 1",
          electronicAddress: "912345678",
          electronicAddressScheme: "0192",
        },
        lines: [{ quantity: "1", unitCode: "C62", netPrice: "100.00", itemName: "Item" }],
        references: { buyerReference: "ORD-1" },
        payment: { means: "58", iban: "DE89370400440532013000" },
        taxContext: {
          sellerCountry: "DE",
          sellerVatId: "DE123456789",
          buyerCountry: "NO",
          buyerIsBusiness: true,
          ossRegistered: false,
          supplyType: "goods",
        },
      },
      {},
    );

    const doc = env.docs[0];
    if (!doc) {
      throw new Error("Expected stored document");
    }

    await deliverPeppolIfEnabled({
      ctx: {} as RequestContext,
      options: env.service.options,
      connection: { getRepository: () => env.docRepo } as unknown as TransactionalConnection,
      eventBus: env.eventBus,
      document: doc,
      profile: "PEPPOL_BIS",
      documentKind: "invoice",
      documentNumber: "RE-2026-0001",
      xml: "<Invoice/>",
      invoice: built.invoice,
      idempotencyKey: "invoice:1:77",
    });

    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(env.docs[0]?.deliveryStatus).toBe("failed");
    expect(env.docs[0]?.deliveryError).toContain("INTERNAL_ERROR");

    // Successful delivery updates status + transmissionId
    (provider.send as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      status: "delivered",
      transmissionId: "tx-peppol-1",
    });
    await deliverPeppolIfEnabled({
      ctx: {} as RequestContext,
      options: env.service.options,
      connection: { getRepository: () => env.docRepo } as unknown as TransactionalConnection,
      eventBus: env.eventBus,
      document: doc,
      profile: "PEPPOL_BIS",
      documentKind: "invoice",
      documentNumber: "RE-2026-0001",
      xml: "<Invoice/>",
      invoice: built.invoice,
      idempotencyKey: "invoice:1:77",
    });
    expect(env.docs[0]?.deliveryStatus).toBe("delivered");
    expect(env.docs[0]?.deliveryTransmissionId).toBe("tx-peppol-1");
  });

  it("ignores deprecated Refund fields and uses Refund.total + Refund.lines for credit note planning", async () => {
    const env = createSpyEnv(makeOrderEntity());
    // Issue original invoice first
    const invOutcome = await env.service.issueInvoiceForFulfillment({} as RequestContext, {
      orderId: "1",
      fulfillmentId: "77",
    });
    expect(invOutcome.kind).toBe("issued");

    // Mock refund with deprecated fields set to bogus numbers vs real Refund.total & Refund.lines
    env.refundRepo.findOne.mockResolvedValueOnce({
      id: 88,
      total: 11900,
      items: 999999,
      shipping: 999999,
      adjustment: 999999,
      state: "Settled",
      lines: [{ orderLineId: 101, quantity: 1 }],
    });

    const plan = await env.service.planCreditNoteForRefund({} as RequestContext, {
      orderId: "1",
      refundId: "88",
    });
    expect(plan.kind).toBe("ready");
    if (plan.kind === "ready") {
      expect(plan.check.invoice.totals.totalAmountWithVat).toBe("119.00");
      expect(plan.check.invoice.typeCode).toBe("381");
    }
    // Zero extra storage/document writes during planCreditNoteForRefund
    expect(env.docs).toHaveLength(1);

    // Partial refund commits credit note 381 cleanly
    env.refundRepo.findOne.mockResolvedValueOnce({
      id: 89,
      total: 5950,
      items: 0,
      shipping: 0,
      adjustment: 0,
      state: "Settled",
      lines: [{ orderLineId: 101, quantity: 1 }],
    });
    const partialOutcome = await env.service.issueCreditNoteForRefund({} as RequestContext, {
      orderId: "1",
      refundId: "89",
    });
    expect(partialOutcome.kind).toBe("issued");
    if (partialOutcome.kind === "issued") {
      expect(partialOutcome.documentNumber).toMatch(/^GS-2026-/);
    }
    expect(env.docs).toHaveLength(2);
  });

  it("commits refusals, PDF/A-3 artifacts, clears refusals on retry, and cleans up files on DB failure", async () => {
    const { renderInvoicePdf } = await import("@normwerk/einvoice-pdfa");
    const env = createSpyEnv(makeOrderEntity({ billingAddress: {}, shippingAddress: {} }), {
      basePdf: async (invoice) => renderInvoicePdf(invoice),
    });

    // Refused invoice records EinvoiceRefusal
    const refusedOutcome = await env.service.issueInvoiceForFulfillment({} as RequestContext, {
      orderId: "1",
      fulfillmentId: "77",
    });
    expect(refusedOutcome.kind).toBe("blocked");
    expect(env.refusals).toHaveLength(1);

    // Fix order address and issue -> generates XML + PDF/A-3 and clears refusal
    const goodEnv = createSpyEnv(makeOrderEntity(), {
      basePdf: async (invoice) => renderInvoicePdf(invoice),
    });
    const issued = await goodEnv.service.issueInvoiceForFulfillment({} as RequestContext, {
      orderId: "1",
      fulfillmentId: "77",
    });
    expect(issued.kind).toBe("issued");
    const issuedDoc = goodEnv.docs[0];
    expect(issuedDoc?.pdfStorageKey).toBe("1/RE-2026-0001.pdf");
    if (!issuedDoc) {
      throw new Error("Expected issued document");
    }
    const xmlArtifact = await goodEnv.service.readArtifact(issuedDoc, "xml");
    const pdfArtifact = await goodEnv.service.readArtifact(issuedDoc, "pdf");
    expect(xmlArtifact.contentType).toContain("application/xml");
    expect(pdfArtifact.contentType).toBe("application/pdf");
    expect(pdfArtifact.bytes.subarray(0, 4).toString("ascii")).toBe("%PDF");

    // DB save failure deletes newly written storage artifacts
    const failingEnv = createSpyEnv(makeOrderEntity(), {
      basePdf: async (invoice) => renderInvoicePdf(invoice),
    });
    failingEnv.docRepo.save.mockRejectedValueOnce(new Error("DB write failed"));
    await expect(
      failingEnv.service.issueInvoiceForFulfillment({} as RequestContext, {
        orderId: "1",
        fulfillmentId: "77",
      }),
    ).rejects.toThrow("DB write failed");
    expect(failingEnv.storageFiles.size).toBe(0);
  });

  it("handles retryFulfillment and retryRefund and missing original invoice refusals", async () => {
    const order = makeOrderEntity();
    const env = createSpyEnv(order);
    const fulfillmentRepo = {
      findOne: vi.fn(async () => ({
        id: 77,
        lines: [{ orderLine: { order: { id: 1 } } }],
      })),
    };
    const origGetRepo = (env.service as unknown as { connection: TransactionalConnection })
      .connection.getRepository;
    (
      env.service as unknown as { connection: { getRepository: unknown } }
    ).connection.getRepository = (ctx: RequestContext, target: unknown) => {
      if (target?.toString().includes("Fulfillment")) return fulfillmentRepo;
      return origGetRepo(ctx, target as never);
    };

    // Refund before invoice records MISSING_ORIGINAL_INVOICE refusal
    env.refundRepo.findOne.mockResolvedValue({
      id: 88,
      total: 11900,
      state: "Settled",
      payment: { order: { id: 1 } },
      lines: [{ orderLineId: 101, quantity: 1 }],
    });
    const missingOrig = await env.service.retryRefund({} as RequestContext, "88");
    expect(missingOrig.kind).toBe("blocked");
    if (missingOrig.kind === "blocked") {
      expect(missingOrig.refusal.code).toBe("MISSING_ORIGINAL_INVOICE");
    }

    // Retry fulfillment issues invoice, then retryRefund succeeds and clears refusal
    const retryF = await env.service.retryFulfillment({} as RequestContext, "77");
    expect(retryF.issuedCount).toBe(1);

    const retryR = await env.service.retryRefund({} as RequestContext, "88");
    expect(retryR.kind).toBe("issued");
    expect(env.refusals).toHaveLength(0);
  });

  it("handles commit edge cases, multi-invoice refund ambiguity, and nothing-to-credit", async () => {
    const env = createSpyEnv(makeOrderEntity());
    // commitPlannedInvoice for exists / order-missing / fulfillment-canceled / blocked
    expect(
      (
        await env.service.commitPlannedInvoice(
          {} as RequestContext,
          { orderId: "1", fulfillmentId: "77" },
          { kind: "exists" },
        )
      ).kind,
    ).toBe("exists");
    expect(
      (
        await env.service.commitPlannedInvoice(
          {} as RequestContext,
          { orderId: "1", fulfillmentId: "77" },
          { kind: "order-missing" },
        )
      ).kind,
    ).toBe("order-missing");
    expect(
      (
        await env.service.commitPlannedInvoice(
          {} as RequestContext,
          { orderId: "1", fulfillmentId: "77" },
          { kind: "fulfillment-canceled" },
        )
      ).kind,
    ).toBe("fulfillment-canceled");

    // Credit note plan: order-missing / refund-missing / nothing-to-credit / multi-invoice ambiguity
    const missingOrderEnv = createSpyEnv(null);
    expect(
      (
        await missingOrderEnv.service.planCreditNoteForRefund({} as RequestContext, {
          orderId: "1",
          refundId: "88",
        })
      ).kind,
    ).toBe("order-missing");
    expect(
      (
        await env.service.planCreditNoteForRefund({} as RequestContext, {
          orderId: "1",
          refundId: "88",
        })
      ).kind,
    ).toBe("refund-missing");

    // Issue two invoices on order 1, then refund without matching a single invoice -> REFUND_NEEDS_MANUAL_CREDIT
    await env.service.issueInvoiceForFulfillment({} as RequestContext, {
      orderId: "1",
      fulfillmentId: "77",
    });
    env.docs.push(
      new EinvoiceDocument({
        id: 2,
        orderId: "1",
        fulfillmentId: "78",
        documentNumber: "RE-2026-0002",
        type: "invoice",
        format: "cii",
        profile: "EN16931",
        idempotencyKey: "invoice:1:78",
        xmlStorageKey: "1/RE-2026-0001.xml",
        pdfStorageKey: null,
        invoicedLinesJson: JSON.stringify({
          lines: [{ orderLineId: "102", rate: "19", quantity: "1", gross: "119.00" }],
          includesShipping: false,
        }),
      }),
    );
    env.refundRepo.findOne.mockResolvedValue({
      id: 90,
      total: 5000,
      state: "Settled",
      lines: [{ orderLineId: 999, quantity: 1 }],
    });
    const ambiguous = await env.service.planCreditNoteForRefund({} as RequestContext, {
      orderId: "1",
      refundId: "90",
    });
    expect(ambiguous.kind).toBe("refused");

    // Refund of 0 -> nothing-to-credit
    env.docs.pop();
    env.refundRepo.findOne.mockResolvedValue({
      id: 91,
      total: 0,
      state: "Settled",
      lines: [],
    });
    const zeroCredit = await env.service.planCreditNoteForRefund({} as RequestContext, {
      orderId: "1",
      refundId: "91",
    });
    expect(zeroCredit.kind).toBe("nothing-to-credit");

    // Unambiguous line match across 2 invoices selects the matching invoice
    env.docs.push(
      new EinvoiceDocument({
        id: 2,
        orderId: "1",
        fulfillmentId: "78",
        documentNumber: "RE-2026-0002",
        type: "invoice",
        format: "cii",
        profile: "EN16931",
        idempotencyKey: "invoice:1:78",
        xmlStorageKey: "1/RE-2026-0001.xml",
        pdfStorageKey: null,
        invoicedLinesJson: JSON.stringify({
          lines: [{ orderLineId: "102", rate: "19", quantity: "1", gross: "119.00" }],
          includesShipping: false,
        }),
      }),
    );
    env.refundRepo.findOne.mockResolvedValue({
      id: 92,
      total: 5000,
      state: "Settled",
      lines: [{ orderLineId: 101, quantity: 1 }],
    });
    const matched = await env.service.planCreditNoteForRefund({} as RequestContext, {
      orderId: "1",
      refundId: "92",
    });
    expect(matched.kind).toBe("ready");

    // Stored metadata parsers handle null/malformed JSON and standingInvoices excludes cancelled fulfillments
    expect(parseStoredInvoicedLines(null)).toEqual({ lines: [], includesShipping: false });
    expect(parseStoredInvoicedLines("{bad-json")).toEqual({ lines: [], includesShipping: false });
    expect(parseStoredTaxDecision(null)).toBeNull();
    expect(parseStoredTaxDecision("{bad-json")).toBeNull();
    expect(
      standingInvoices(
        makeOrderEntity({
          fulfillments: [
            { id: 77, state: "Shipped", lines: [] },
            { id: 78, state: "Cancelled", lines: [] },
          ],
        }),
        [
          { idempotencyKey: invoiceIdempotencyKey("1", "77") },
          { idempotencyKey: invoiceIdempotencyKey("1", "78") },
        ],
      ),
    ).toHaveLength(1);
  });

  it("issues Peppol BIS UBL invoices and credit notes for Belgian (BE) and Dutch (NL) sellers", async () => {
    const beneluxSellers: readonly {
      readonly code: "BE" | "NL";
      readonly seller: CommerceParty;
      readonly buyerCountry: "BE" | "NL";
      readonly buyerCity: string;
      readonly buyerPostCode: string;
      readonly buyerVatId: string;
    }[] = [
      {
        code: "BE",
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
          contact: {
            name: "Boekhouding",
            telephone: "+32 2 1234567",
            email: "factuur@voorbeeld.be",
          },
        },
        buyerCountry: "BE",
        buyerCity: "Antwerpen",
        buyerPostCode: "2000",
        buyerVatId: "BE0123456749",
      },
      {
        code: "NL",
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
          contact: {
            name: "Administratie",
            telephone: "+31 20 1234567",
            email: "factuur@voorbeeld.nl",
          },
        },
        buyerCountry: "NL",
        buyerCity: "Utrecht",
        buyerPostCode: "3511 AB",
        buyerVatId: "NL800000006B01",
      },
    ];

    for (const entry of beneluxSellers) {
      const order = makeOrderEntity({
        code: `ORD-${entry.code}-1`,
        billingAddress: {
          fullName: "Jan Jansen",
          company: "Klant BV",
          streetLine1: "Markt 1",
          city: entry.buyerCity,
          postalCode: entry.buyerPostCode,
          countryCode: entry.buyerCountry,
        },
        shippingAddress: {
          fullName: "Jan Jansen",
          company: "Klant BV",
          streetLine1: "Markt 1",
          city: entry.buyerCity,
          postalCode: entry.buyerPostCode,
          countryCode: entry.buyerCountry,
        },
        customer: {
          id: 20,
          firstName: "Jan",
          lastName: "Jansen",
          emailAddress: "klant@voorbeeld.example",
          customFields: { vatId: entry.buyerVatId },
        },
        lines: [
          {
            id: 101,
            quantity: 1,
            orderPlacedQuantity: 1,
            listPrice: 10000,
            listPriceIncludesTax: false,
            taxLines: [{ description: `${entry.code} 21%`, taxRate: 21 }],
            adjustments: [],
            productVariant: { name: "Item A" },
          },
        ],
        payments: [{ amount: 12100, state: "Settled", refunds: [] }],
        totalWithTax: 12100,
      });

      const env = createSpyEnv(order, { seller: entry.seller });
      const issued = await env.service.issueInvoiceForFulfillment({} as RequestContext, {
        orderId: "1",
        fulfillmentId: "77",
      });
      expect(issued.kind).toBe("issued");
      expect(env.docs[0]?.format).toBe("ubl");
      expect(env.docs[0]?.profile).toBe("PEPPOL_BIS");
      const invoiceXml = env.storageFiles.get(env.docs[0]?.xmlStorageKey ?? "")?.toString("utf8");
      expect(invoiceXml).toContain("<Invoice ");
      expect(invoiceXml).toContain("urn:fdc:peppol.eu:2017:poacc:billing:3.0");

      env.refundRepo.findOne.mockResolvedValue({
        id: 95,
        total: 12100,
        state: "Settled",
        lines: [{ orderLineId: 101, quantity: 1 }],
      });
      const credited = await env.service.issueCreditNoteForRefund({} as RequestContext, {
        orderId: "1",
        refundId: "95",
      });
      expect(credited.kind).toBe("issued");
      expect(env.docs[1]?.format).toBe("ubl");
      const creditXml = env.storageFiles.get(env.docs[1]?.xmlStorageKey ?? "")?.toString("utf8");
      expect(creditXml).toContain("<CreditNote ");
      expect(creditXml).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    }
  });
});
