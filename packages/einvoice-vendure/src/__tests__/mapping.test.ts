import { describe, expect, it } from "vitest";
import type { CommerceParty } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import {
  buildShipmentScope,
  chargedForShipment,
  issueDateInSellerTimeZone,
  mapOrderToCommerceInvoiceInput,
  minorToAmount,
  minorToUnitPrice,
  orderPaidInFull,
  type VendureOrderLike,
} from "../mapping/order-to-commerce-input.js";
import { describeChargedReconciliation, reconcileWithCharged } from "../mapping/reconciliation.js";
import {
  decideCreditScope,
  extractDeliveryDateFromXml,
  extractGrandTotalFromXml,
  extractGrossByRateFromXml,
  extractIssueDateFromXml,
  invoicedLineValues,
  refundLinesToCredit,
  toPartialCreditNoteInput,
} from "../mapping/credit-note.js";
import { PluginError } from "../errors.js";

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

function baseOrder(overrides: Partial<VendureOrderLike> = {}): VendureOrderLike {
  return {
    id: 1,
    code: "ORD-1001",
    currencyCode: "EUR",
    customer: {
      id: 10,
      firstName: "Max",
      lastName: "Mustermann",
      emailAddress: "buyer@kunde.example",
      customFields: { vatId: null },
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
        quantity: 2,
        orderPlacedQuantity: 2,
        listPrice: 5000,
        listPriceIncludesTax: false,
        taxLines: [{ description: "DE 19%", taxRate: 19 }],
        adjustments: [],
        productVariant: { name: "Widget", sku: "WID-1" },
      },
    ],
    shippingLines: [
      {
        id: 201,
        listPrice: 500,
        listPriceIncludesTax: false,
        taxLines: [{ description: "DE 19%", taxRate: 19 }],
        adjustments: [],
        shippingMethod: { name: "Standard", code: "std" },
      },
    ],
    payments: [{ amount: 12495, state: "Settled", refunds: [] }],
    totalWithTax: 12495,
    channels: [{ pricesIncludeTax: false }],
    customFields: {},
    ...overrides,
  };
}

describe("Vendure mapping and money math", () => {
  it("converts minor units across MoneyStrategy precisions", () => {
    expect(minorToAmount(12345, 2)).toBe("123.45");
    expect(minorToUnitPrice(12345, 2)).toBe("123.4500");
    expect(minorToAmount(123456, 3)).toBe("123.46");
    expect(minorToUnitPrice(12345, 3)).toBe("12.3450");
  });

  it("maps net and tax-inclusive channels, promotions, order discounts, and multi-shipping lines", async () => {
    const commerce = await import("@normwerk/einvoice-commerce");
    const order = baseOrder({
      lines: [
        {
          id: 101,
          quantity: 2,
          orderPlacedQuantity: 2,
          listPrice: 11900,
          listPriceIncludesTax: true,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [
            {
              type: "PROMOTION",
              amount: -2000,
              description: "Item promo",
              adjustmentSource: "PROMO:1",
            },
            {
              type: "DISTRIBUTED_ORDER_PROMOTION",
              amount: -1000,
              description: "Order coupon",
              adjustmentSource: "PROMO:2",
            },
          ],
          productVariant: { name: "Gross Widget" },
        },
        {
          id: 102,
          quantity: 1,
          orderPlacedQuantity: 1,
          listPrice: 1070,
          listPriceIncludesTax: true,
          taxLines: [{ description: "DE 7%", taxRate: 7 }],
          adjustments: [],
          productVariant: { name: "Book" },
        },
      ],
      shippingLines: [
        {
          id: 201,
          listPrice: 595,
          listPriceIncludesTax: true,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [{ type: "PROMOTION", amount: -100, description: "Ship promo" }],
          shippingMethod: { name: "DHL" },
        },
        {
          id: 202,
          listPrice: 200,
          listPriceIncludesTax: true,
          taxLines: [{ description: "DE 7%", taxRate: 7 }],
          adjustments: [],
          shippingMethod: { name: "Packaging" },
        },
      ],
    });

    const input = mapOrderToCommerceInvoiceInput(order, {
      seller: SELLER,
      kind: "invoice",
      issueDate: "2026-04-01",
      payment: { means: "58", iban: "DE89370400440532013000" },
    });

    expect(input.lines[0]?.priceInclVat).toBe("119.0000");
    expect(input.lines[0]?.allowances).toEqual([{ amount: "20.00", reason: "Item promo" }]);
    expect(input.discounts).toEqual([{ amountInclVat: "10.00", reason: "Order coupon" }]);
    expect(input.shipping).toEqual({
      amountInclVat: "6.95",
      reason: "Versand / Shipping: DHL, Packaging",
      chargedVatRate: "19",
    });

    const built = commerce.buildInvoice(
      { ...input, document: { ...input.document, number: "RE-2026-0001" } },
      {},
    );
    expect(built.invoice.totals.totalAmountWithVat).toBe("225.65");
  });

  it("prorates line allowances across partial fulfillments with remainder on the final shipment", () => {
    const order = baseOrder({
      lines: [
        {
          id: 101,
          quantity: 3,
          orderPlacedQuantity: 3,
          listPrice: 1000,
          listPriceIncludesTax: false,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [{ type: "PROMOTION", amount: -100, description: "Odd cent promo" }],
          productVariant: { name: "Mug" },
        },
      ],
    });

    const first = buildShipmentScope(
      order,
      { id: 1, state: "Shipped", lines: [{ orderLineId: 101, quantity: 1 }] },
      [],
      true,
      "2026-04-01",
    );
    const firstAllowance = first.lines[0]?.allowance;
    expect(firstAllowance).toBe("0.33");
    if (!firstAllowance) {
      throw new Error("Expected first shipment line allowance");
    }

    const second = buildShipmentScope(
      order,
      { id: 2, state: "Shipped", lines: [{ orderLineId: 101, quantity: 2 }] },
      [{ orderLineId: "101", quantity: "1", allowance: firstAllowance }],
      false,
      "2026-04-02",
    );
    expect(second.lines[0]?.allowance).toBe("0.67");
    expect(second.includesShipping).toBe(false);
  });

  it("handles customFields overrides, missing buyer country, and paid-in-full calculation", () => {
    const order = baseOrder({
      customFields: {
        vatId: "FR40303265045",
        buyerReference: "PO-9988",
        regimeOverride: "reverse-charge",
        ossRateOverride: "20",
      },
      customer: {
        id: 10,
        emailAddress: "fr@buyer.example",
        customFields: { vatId: "DE999999999" },
      },
    });
    const input = mapOrderToCommerceInvoiceInput(order, {
      seller: SELLER,
      kind: "invoice",
      issueDate: "2026-04-01",
      payment: { means: "58", iban: "DE89370400440532013000" },
    });
    expect(input.buyer.vatIdentifier).toBe("FR40303265045");
    expect(input.references?.buyerReference).toBe("PO-9988");
    expect(input.taxContext.regimeOverride).toEqual({ kind: "reverse-charge" });
    expect(input.taxContext.ossRateOverride).toBe("20");
    expect(orderPaidInFull(order)).toBe(true);
    expect(
      orderPaidInFull(
        baseOrder({
          payments: [
            { amount: 12495, state: "Settled", refunds: [{ total: 5000, state: "Settled" }] },
          ],
        }),
      ),
    ).toBe(false);

    expect(() =>
      mapOrderToCommerceInvoiceInput(baseOrder({ billingAddress: {}, shippingAddress: {} }), {
        seller: SELLER,
        kind: "invoice",
        issueDate: "2026-04-01",
        payment: { means: "58" },
      }),
    ).toThrow(PluginError);

    expect(() =>
      mapOrderToCommerceInvoiceInput(baseOrder({ customFields: { regimeOverride: "{not-json" } }), {
        seller: SELLER,
        kind: "invoice",
        issueDate: "2026-04-01",
        payment: { means: "58" },
      }),
    ).toThrow(PluginError);

    expect(() =>
      mapOrderToCommerceInvoiceInput(
        baseOrder({ customFields: { regimeOverride: "unknown-mode" } }),
        {
          seller: SELLER,
          kind: "invoice",
          issueDate: "2026-04-01",
          payment: { means: "58" },
        },
      ),
    ).toThrow(PluginError);

    const jsonOverride = mapOrderToCommerceInvoiceInput(
      baseOrder({
        customFields: {
          regimeOverride: JSON.stringify({ kind: "exempt", reasonText: "§4 Nr. 14 UStG" }),
        },
      }),
      {
        seller: SELLER,
        kind: "invoice",
        issueDate: "2026-04-01",
        payment: { means: "58" },
      },
    );
    expect(jsonOverride.taxContext.regimeOverride).toEqual({
      kind: "exempt",
      reasonText: "§4 Nr. 14 UStG",
    });

    // Mixed net & gross lines keep order discounts on each line in its own price basis
    const mixedBasisOrder = baseOrder({
      lines: [
        {
          id: 101,
          quantity: 1,
          orderPlacedQuantity: 1,
          listPrice: 10000,
          listPriceIncludesTax: false,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [{ type: "DISTRIBUTED_ORDER_PROMOTION", amount: -500 }],
          productVariant: { translations: [{ name: "Translated Net Item" }] },
        },
        {
          id: 102,
          quantity: 1,
          orderPlacedQuantity: 1,
          listPrice: 11900,
          listPriceIncludesTax: true,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [],
          productVariant: { sku: "SKU-GROSS" },
        },
      ],
      shippingLines: [
        {
          id: 201,
          listPrice: 595,
          listPriceIncludesTax: true,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [],
        },
        {
          id: 202,
          listPrice: 500,
          listPriceIncludesTax: false,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [],
        },
      ],
    });
    const mixedInput = mapOrderToCommerceInvoiceInput(mixedBasisOrder, {
      seller: SELLER,
      kind: "invoice",
      issueDate: "2026-04-01",
      payment: { means: "58" },
    });
    expect(mixedInput.discounts).toBeUndefined();
    expect(mixedInput.lines[0]?.allowances).toEqual([
      { amount: "5.00", reason: "Rabatt / Discount" },
    ]);
    expect(mixedInput.shipping?.amount).toBe("10.00");
  });

  it("formats seller timezone issue date without UTC midnight shift", () => {
    // 2026-01-01T23:30:00Z is 2026-01-02 in Europe/Berlin (UTC+1).
    expect(issueDateInSellerTimeZone("DE", new Date("2026-01-01T23:30:00.000Z"))).toBe(
      "2026-01-02",
    );
    for (const country of ["NO", "DK", "SE", "BE", "NL"] as const) {
      expect(issueDateInSellerTimeZone(country, new Date("2026-12-31T23:30:00.000Z"))).toBe(
        "2027-01-01",
      );
      expect(issueDateInSellerTimeZone(country, new Date("2026-06-30T22:30:00.000Z"))).toBe(
        "2026-07-01",
      );
    }
  });
});

describe("Reconciliation and credit note helpers", () => {
  it("reconciles match, gross notice, net overcharge notice, and blocks", () => {
    const order = baseOrder();
    const shipment = buildShipmentScope(
      order,
      { id: 1, state: "Shipped", lines: [{ orderLineId: 101, quantity: 2 }] },
      [],
      true,
      "2026-04-01",
    );
    const charged = chargedForShipment(order, shipment);
    expect(charged.total).toBe(12495);
    expect(charged.vat).toBe(1995);

    expect(
      reconcileWithCharged(
        { totals: { totalAmountWithVat: "124.95", totalVatAmount: "19.95" } },
        charged,
      ).outcome,
    ).toBe("match");

    const overcharged = reconcileWithCharged(
      { totals: { totalAmountWithVat: "105.00", totalVatAmount: "0.00" } },
      charged,
    );
    expect(overcharged.outcome).toBe("notice");
    if (overcharged.outcome === "notice") {
      expect(overcharged.notice.code).toBe("VAT_OVERCHARGED");
      expect(overcharged.notice.refundDue).toBe("19.95");
      expect(describeChargedReconciliation(overcharged.notice)).toContain("19.95");
    }

    const grossNotice = reconcileWithCharged(
      { totals: { totalAmountWithVat: "124.95", totalVatAmount: "10.00" } },
      { total: 12495, vat: 1995, priceBasis: "gross", tolerance: 2, shippingVatCents: 0 },
    );
    expect(grossNotice.outcome).toBe("notice");

    const blockedHighVat = reconcileWithCharged(
      { totals: { totalAmountWithVat: "130.00", totalVatAmount: "25.00" } },
      charged,
    );
    expect(blockedHighVat.outcome).toBe("block");
    if (blockedHighVat.outcome === "block") {
      expect(blockedHighVat.block.code).toBe("INVOICE_VAT_ABOVE_CHARGED");
      expect(describeChargedReconciliation(blockedHighVat.block)).toContain("14c");
    }

    const missingTotals = reconcileWithCharged(
      { totals: { totalAmountWithVat: "100.00", totalVatAmount: "19.00" } },
      { total: null, vat: null, priceBasis: "net", tolerance: 2, shippingVatCents: 0 },
    );
    expect(missingTotals.outcome).toBe("block");
    if (missingTotals.outcome === "block") {
      expect(missingTotals.block.code).toBe("CHARGED_TOTALS_MISSING");
      expect(describeChargedReconciliation(missingTotals.block)).toContain("Vendure");
    }

    const mismatch = reconcileWithCharged(
      {
        totals: { totalAmountWithVat: "120.00", totalVatAmount: "19.00" },
        documentLevelCharges: [
          { amount: "5.00", vatRate: "19" },
          { amount: "5.00", vatRate: "7" },
        ],
      },
      { total: 12495, vat: 1995, priceBasis: "mixed", tolerance: 2, shippingVatCents: 190 },
    );
    expect(mismatch.outcome).toBe("block");
    if (mismatch.outcome === "block") {
      expect(mismatch.block.code).toBe("INVOICE_TOTAL_MISMATCH");
      expect(describeChargedReconciliation(mismatch.block)).toContain("mixes");
    }

    const grossSplitNotice = reconcileWithCharged(
      {
        totals: { totalAmountWithVat: "124.95", totalVatAmount: "19.35" },
        documentLevelCharges: [
          { amount: "5.00", vatRate: "19" },
          { amount: "5.00", vatRate: "7" },
        ],
      },
      { total: 12495, vat: 1995, priceBasis: "gross", tolerance: 2, shippingVatCents: 190 },
    );
    expect(grossSplitNotice.outcome).toBe("notice");
    if (grossSplitNotice.outcome === "notice") {
      expect(grossSplitNotice.notice.cause).toBe("shipping-split-across-rates");
      expect(describeChargedReconciliation(grossSplitNotice.notice)).toContain("splits shipping");
    }
  });

  it("extracts CII and UBL dates/totals/rates and maps RefundLine partial credits", async () => {
    const commerce = await import("@normwerk/einvoice-commerce");
    const cii = await import("@normwerk/einvoice-cii");
    const ubl = await import("@normwerk/einvoice-ubl");

    const input = mapOrderToCommerceInvoiceInput(baseOrder(), {
      seller: SELLER,
      kind: "invoice",
      issueDate: "2026-04-01",
      payment: { means: "58", iban: "DE89370400440532013000" },
    });
    const built = commerce.buildInvoice(
      { ...input, document: { ...input.document, number: "RE-2026-0001" } },
      {},
    );
    const ciiXml = cii.serializeCii(built.invoice, { profile: "en16931-cii" }).xml;
    const ublXml = ubl.serializeUbl(built.invoice, { profile: "peppol-bis-3.0" }).xml;

    expect(extractIssueDateFromXml(ciiXml)).toBe("2026-04-01");
    expect(extractDeliveryDateFromXml(ciiXml)).toBe("2026-04-01");
    expect(extractGrandTotalFromXml(ciiXml)).toBe("124.95");
    expect(extractGrossByRateFromXml(ciiXml)).toEqual([{ rate: "19", gross: "124.95" }]);

    expect(extractIssueDateFromXml(ublXml)).toBe("2026-04-01");
    expect(extractDeliveryDateFromXml(ublXml)).toBe("2026-04-01");
    expect(extractGrandTotalFromXml(ublXml)).toBe("124.95");
    expect(extractGrossByRateFromXml(ublXml)).toEqual([{ rate: "19", gross: "124.95" }]);
    expect(
      extractGrandTotalFromXml(
        ublXml.replace(
          '<cbc:PayableAmount currencyID="EUR">124.95</cbc:PayableAmount>',
          '<cbc:PayableAmount currencyID="EUR">0.00</cbc:PayableAmount>',
        ),
      ),
    ).toBe("124.95");

    expect(
      decideCreditScope({
        requested: "124.95",
        invoiceTotal: "124.95",
        creditedTotals: [],
        tolerance: "0.03",
      }),
    ).toEqual({ kind: "full" });
    expect(
      decideCreditScope({
        requested: "50.00",
        invoiceTotal: "124.95",
        creditedTotals: [],
        tolerance: "0.03",
      }),
    ).toEqual({ kind: "partial", gross: "50.00" });
    expect(
      decideCreditScope({
        requested: "50.00",
        invoiceTotal: "124.95",
        creditedTotals: ["124.95"],
        tolerance: "0.03",
      }),
    ).toEqual({ kind: "none" });

    const lines = invoicedLineValues([{ orderLineId: "101" }], built.invoice.lines);
    const returns = refundLinesToCredit("55", [{ orderLineId: 101, quantity: 1 }], lines);
    expect(returns).toEqual([{ id: "55", byRate: [{ rate: "19", gross: "59.50" }] }]);

    const partial = toPartialCreditNoteInput(
      input,
      [
        {
          gross: "59.50",
          taxRateKind: undefined,
          chargedVatRate: "19",
          invoicedVatRate: "19",
          label: "Rückgabe / Return",
        },
      ],
      "RE-2026-0001",
    );
    expect(partial.lines).toHaveLength(1);
    expect(partial.lines[0]?.priceInclVat).toBe("59.50");
    expect(partial.shipping).toBeUndefined();

    expect(() => extractIssueDateFromXml("<bad/>")).toThrow();
    expect(() => extractGrandTotalFromXml("<bad/>")).toThrow();
    expect(() => extractGrossByRateFromXml("<bad/>")).toThrow();
    expect(() => extractGrossByRateFromXml("<Invoice/>")).toThrow();
    expect(extractDeliveryDateFromXml("<Invoice/>")).toBeUndefined();
    expect(extractDeliveryDateFromXml("<CrossIndustryInvoice/>")).toBeUndefined();
  });
});
