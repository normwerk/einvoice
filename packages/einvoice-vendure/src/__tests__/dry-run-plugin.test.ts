import { describe, expect, it, vi } from "vitest";
import type { CommerceParty, VatIdVerifier } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type {
  ConfigService,
  EventBus,
  RequestContext,
  TransactionalConnection,
} from "@vendure/core";
import { EinvoiceDryRunService } from "../dry-run.service.js";
import { EinvoiceService, invoiceIdempotencyKey } from "../einvoice.service.js";
import { EinvoiceDocument } from "../entities/einvoice-document.entity.js";
import { EinvoiceVendurePlugin } from "../plugin.js";
import type { EinvoiceStorageStrategy } from "../storage.js";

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

function makeDryRunOrder(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    code: `ORD-${id}`,
    currencyCode: "EUR",
    active: false,
    orderPlacedAt: new Date("2026-04-05T10:00:00.000Z"),
    createdAt: new Date("2026-04-05T10:00:00.000Z"),
    customer: {
      id: 10 + id,
      firstName: "Max",
      lastName: "Mustermann",
      emailAddress: `buyer${id}@kunde.example`,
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
        id: 100 + id,
        quantity: 2,
        orderPlacedQuantity: 2,
        listPrice: 5000,
        listPriceIncludesTax: false,
        taxLines: [{ description: "DE 19%", taxRate: 19 }],
        adjustments: [],
        productVariant: { name: "Item" },
      },
    ],
    shippingLines: [
      {
        id: 200 + id,
        listPrice: 500,
        listPriceIncludesTax: false,
        taxLines: [{ description: "DE 19%", taxRate: 19 }],
        adjustments: [],
        shippingMethod: { name: "DHL" },
      },
    ],
    fulfillments: [
      {
        id: 1000 + id,
        state: "Shipped",
        createdAt: new Date("2026-04-05T12:00:00.000Z"),
        lines: [{ orderLineId: 100 + id, quantity: 2 }],
      },
    ],
    payments: [{ amount: 12495, state: "Settled", refunds: [] }],
    totalWithTax: 12495,
    channels: [{ pricesIncludeTax: false }],
    customFields: {},
    ...overrides,
  };
}

describe("EinvoiceDryRunService", () => {
  it("assesses orders across outcomes with zero DB, counter, storage, or EventBus writes", async () => {
    const orders = [
      // Order 1: already invoiced + one canceled fulfillment + settled refund
      makeDryRunOrder(1, {
        fulfillments: [
          {
            id: 1001,
            state: "Shipped",
            createdAt: new Date("2026-04-05T12:00:00.000Z"),
            lines: [{ orderLineId: 101, quantity: 1 }],
          },
          {
            id: 1002,
            state: "Cancelled",
            createdAt: new Date("2026-04-05T13:00:00.000Z"),
            lines: [{ orderLineId: 101, quantity: 1 }],
          },
        ],
        payments: [
          {
            amount: 12495,
            state: "Settled",
            refunds: [{ id: 901, total: 5000, state: "Settled" }],
          },
        ],
      }),
      // Order 2: two partial shipments (1st ready + carries shipping, 2nd ready without shipping) + EU VAT-ID check
      makeDryRunOrder(2, {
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
            id: 102,
            quantity: 2,
            orderPlacedQuantity: 2,
            listPrice: 5000,
            listPriceIncludesTax: false,
            taxLines: [],
            adjustments: [],
            productVariant: { name: "EU Item" },
          },
        ],
        shippingLines: [],
        fulfillments: [
          {
            id: 2001,
            state: "Shipped",
            createdAt: new Date("2026-04-05T12:00:00.000Z"),
            lines: [{ orderLineId: 102, quantity: 1 }],
          },
          {
            id: 2002,
            state: "Shipped",
            createdAt: new Date("2026-04-06T12:00:00.000Z"),
            lines: [{ orderLineId: 102, quantity: 1 }],
          },
        ],
        customFields: { vatId: "FR40303265045" },
      }),
      // Order 3: refused (missing country)
      makeDryRunOrder(3, {
        billingAddress: {},
        shippingAddress: {},
      }),
      // Order 4: notice (gross price, VAT differs from platform)
      makeDryRunOrder(4, {
        billingAddress: {
          company: "Paris SARL",
          streetLine1: "Rue 2",
          city: "Paris",
          postalCode: "75002",
          countryCode: "FR",
        },
        shippingAddress: {
          company: "Paris SARL",
          streetLine1: "Rue 2",
          city: "Paris",
          postalCode: "75002",
          countryCode: "FR",
        },
        lines: [
          {
            id: 104,
            quantity: 1,
            orderPlacedQuantity: 1,
            listPrice: 10000,
            listPriceIncludesTax: true,
            taxLines: [{ description: "DE 19%", taxRate: 19 }],
            adjustments: [],
            proratedLinePrice: 8403,
            proratedLinePriceWithTax: 10000,
            productVariant: { name: "Gross EU" },
          },
        ],
        shippingLines: [],
        customFields: { vatId: "FR40303265045" },
      }),
      // Order 5: blocked (invoice VAT above charged)
      makeDryRunOrder(5, {
        lines: [
          {
            id: 105,
            quantity: 1,
            orderPlacedQuantity: 1,
            listPrice: 10000,
            listPriceIncludesTax: false,
            taxLines: [{ description: "DE 19%", taxRate: 19 }],
            adjustments: [],
            proratedLinePrice: 5000,
            proratedLinePriceWithTax: 5000,
            productVariant: { name: "Undercharged" },
          },
        ],
        shippingLines: [],
      }),
    ];

    const existingDoc = new EinvoiceDocument({
      id: 1,
      orderId: "1",
      fulfillmentId: "1001",
      type: "invoice",
      idempotencyKey: invoiceIdempotencyKey("1", "1001"),
      invoicedLinesJson: JSON.stringify({
        lines: [{ orderLineId: "101", rate: "19", quantity: "1", gross: "59.50" }],
        includesShipping: true,
      }),
    });

    const storage: EinvoiceStorageStrategy = {
      writeFile: vi.fn(),
      readFile: vi.fn(),
      deleteFile: vi.fn(),
      exists: vi.fn(),
    };
    const numberer = { next: vi.fn() };
    const vatIdVerifier: VatIdVerifier = {
      verify: vi.fn(async (vatId: string) => ({
        vatId,
        status: "valid" as const,
        checkedAt: "2026-04-05",
      })),
    };
    const docSaveSpy = vi.fn();
    const docRepo = {
      count: vi.fn(async () => 0),
      find: vi.fn(async ({ where }: { where: { orderId?: string } }) =>
        where?.orderId === "1" ? [existingDoc] : [],
      ),
      save: docSaveSpy,
    };
    const orderRepo = {
      find: vi.fn(async () => orders),
      findOne: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          orders.find((o) => String(o.id) === String(where.id)) ?? null,
      ),
    };

    const connection = {
      rawConnection: { options: { type: "sqljs" } },
      getRepository: (_ctx: RequestContext, target: unknown) => {
        if (target === EinvoiceDocument) return docRepo;
        return orderRepo;
      },
    } as unknown as TransactionalConnection;

    const configService = {
      entityOptions: { moneyStrategy: { precision: 2 } },
    } as unknown as ConfigService;
    const eventBus = { publish: vi.fn() } as unknown as EventBus;

    const einvoiceService = new EinvoiceService(
      {
        seller: SELLER,
        payment: { means: "58", iban: "DE89370400440532013000" },
        storageStrategy: storage,
        numberer,
        vatIdVerifier,
        now: () => new Date("2026-04-06T15:00:00.000Z"),
      },
      connection,
      configService,
      eventBus,
    );

    const dryRunService = new EinvoiceDryRunService(connection, einvoiceService);
    const report = await dryRunService.runDryRun({} as RequestContext, {
      fromDate: "2026-04-05",
      toDate: "2026-04-06",
    });

    expect(report.schemaVersion).toBe(1);
    expect(report.scope.orders).toBe(5);
    expect(report.scope.alreadyInvoiced).toBe(1);
    expect(report.scope.canceled).toBe(1);
    expect(report.summary.wouldIssue).toBe(2);
    expect(report.summary.wouldIssueWithNotice).toBe(1);
    expect(report.summary.wouldRefuse).toBe(2);
    expect(report.summary.notAssessed).toBe(1);
    // Deduplicated across order 2 (2 fulfillments) + order 4 (1 fulfillment)
    expect(report.vatIdChecks).toEqual({
      distinct: 1,
      valid: 1,
      invalid: 0,
      unavailable: 0,
    });
    expect(vatIdVerifier.verify).toHaveBeenCalledTimes(1);
    expect(numberer.next).not.toHaveBeenCalled();
    expect(storage.writeFile).not.toHaveBeenCalled();
    expect(docSaveSpy).not.toHaveBeenCalled();
    expect(eventBus.publish).not.toHaveBeenCalled();
    // Ensure report JSON contains zero buyer PII
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("Max Mustermann");
    expect(serialized).not.toContain("FR40303265045");
    expect(serialized).not.toContain("Paris SARL");

    // Re-run with includeIssued: false and no date bounds
    const fullDryRun = await dryRunService.runDryRun({} as RequestContext, {
      includeIssued: false,
    });
    expect(fullDryRun.scope.alreadyInvoiced).toBe(0);
    expect(fullDryRun.scope.fromDate).toBeNull();
    expect(fullDryRun.scope.toDate).toBeNull();
  });
});

describe("EinvoiceVendurePlugin", () => {
  it("registers custom fields idempotently via init() and configuration()", () => {
    const pluginClass = EinvoiceVendurePlugin.init({
      seller: SELLER,
      payment: { means: "58", iban: "DE89370400440532013000" },
    });
    expect(pluginClass).toBe(EinvoiceVendurePlugin);
    expect(pluginClass.name).toBe("EinvoiceVendurePlugin");

    const metadataConfigFn = Reflect.getMetadata("configuration", EinvoiceVendurePlugin) as (cfg: {
      customFields: { Customer: { name: string }[]; Order: { name: string }[] };
    }) => { customFields: { Customer: { name: string }[]; Order: { name: string }[] } };
    expect(typeof metadataConfigFn).toBe("function");

    const mockConfig = {
      customFields: {
        Customer: [] as { name: string }[],
        Order: [] as { name: string }[],
      },
    };
    metadataConfigFn(mockConfig);
    metadataConfigFn(mockConfig);

    expect(mockConfig.customFields.Customer.map((f) => f.name)).toEqual(["vatId"]);
    expect(mockConfig.customFields.Order.map((f) => f.name)).toEqual([
      "vatId",
      "buyerReference",
      "regimeOverride",
      "ossRateOverride",
    ]);
  });
});
