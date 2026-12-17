import type {
  CommerceCharge,
  CommerceInvoiceInput,
  CommerceLine,
  CommerceLineAllowance,
  CommerceParty,
  CommerceShipping,
  RegimeOverride,
} from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type {
  Amount,
  CountryCode,
  CurrencyCode,
  EasCode,
  IsoDate,
  PaymentMeansCode,
} from "@normwerk/einvoice-model" with {
  "resolution-mode": "import",
};
import { PluginError } from "../errors.js";
import type { ChargedAmounts, PriceBasis } from "./reconciliation.js";

export const UNALLOCATED_DOCUMENT_NUMBER = "UNALLOCATED";

export interface VendureTaxLineLike {
  readonly description?: string | null;
  readonly taxRate: number;
}

export interface VendureAdjustmentLike {
  readonly adjustmentSource?: string | null;
  readonly amount: number;
  readonly description?: string | null;
  readonly type: string;
}

export interface VendureOrderAddressLike {
  readonly fullName?: string | null;
  readonly company?: string | null;
  readonly streetLine1?: string | null;
  readonly streetLine2?: string | null;
  readonly city?: string | null;
  readonly postalCode?: string | null;
  readonly countryCode?: string | null;
}

export interface VendureCustomerLike {
  readonly id?: string | number | null;
  readonly firstName?: string | null;
  readonly lastName?: string | null;
  readonly emailAddress?: string | null;
  readonly customFields?: {
    readonly vatId?: string | null;
    readonly [key: string]: unknown;
  } | null;
  readonly user?: { readonly id: string | number } | null;
}

export interface VendureOrderLineLike {
  readonly id: string | number;
  readonly quantity: number;
  readonly orderPlacedQuantity?: number;
  readonly listPrice: number;
  readonly listPriceIncludesTax?: boolean;
  readonly adjustments?: readonly VendureAdjustmentLike[] | null;
  readonly taxLines?: readonly VendureTaxLineLike[] | null;
  readonly productVariant?: {
    readonly name?: string | null;
    readonly sku?: string | null;
    readonly translations?: readonly { readonly name?: string | null }[] | null;
  } | null;
  readonly proratedLinePrice?: number;
  readonly proratedLinePriceWithTax?: number;
  readonly proratedLineTax?: number;
}

export interface VendureShippingLineLike {
  readonly id?: string | number | null;
  readonly listPrice: number;
  readonly listPriceIncludesTax?: boolean;
  readonly adjustments?: readonly VendureAdjustmentLike[] | null;
  readonly taxLines?: readonly VendureTaxLineLike[] | null;
  readonly shippingMethod?: {
    readonly name?: string | null;
    readonly code?: string | null;
  } | null;
  readonly discountedPrice?: number;
  readonly discountedPriceWithTax?: number;
}

export interface VendureFulfillmentLineLike {
  readonly orderLineId?: string | number | null;
  readonly orderLine?: { readonly id?: string | number | null } | null;
  readonly quantity: number;
}

export interface VendureFulfillmentLike {
  readonly id: string | number;
  readonly state: string;
  readonly createdAt?: string | Date | null;
  readonly lines?: readonly VendureFulfillmentLineLike[] | null;
}

export interface VendurePaymentLike {
  readonly amount: number;
  readonly state: string;
  readonly refunds?:
    | readonly {
        readonly id?: string | number | null;
        readonly total: number;
        readonly state: string;
      }[]
    | null;
}

export interface VendureOrderLike {
  readonly id: string | number;
  readonly code: string;
  readonly currencyCode: string;
  readonly orderPlacedAt?: string | Date | null;
  readonly createdAt?: string | Date | null;
  readonly customer?: VendureCustomerLike | null;
  readonly billingAddress?: VendureOrderAddressLike | null;
  readonly shippingAddress?: VendureOrderAddressLike | null;
  readonly lines: readonly VendureOrderLineLike[];
  readonly shippingLines?: readonly VendureShippingLineLike[] | null;
  readonly fulfillments?: readonly VendureFulfillmentLike[] | null;
  readonly payments?: readonly VendurePaymentLike[] | null;
  readonly channels?: readonly { readonly pricesIncludeTax?: boolean | null }[] | null;
  readonly subTotal?: number;
  readonly subTotalWithTax?: number;
  readonly shipping?: number;
  readonly shippingWithTax?: number;
  readonly totalWithTax?: number;
  readonly customFields?: {
    readonly vatId?: string | null;
    readonly buyerReference?: string | null;
    readonly regimeOverride?: string | null;
    readonly ossRateOverride?: string | null;
    readonly [key: string]: unknown;
  } | null;
}

export interface ShipmentLine {
  readonly orderLineId: string;
  readonly quantity: string;
  readonly allowance: Amount;
  readonly orderDiscountShare: Amount;
  readonly invoicedRate?: string;
}

export interface LineInvoicedBefore {
  readonly orderLineId: string;
  readonly quantity: string;
  readonly allowance?: Amount;
  readonly orderDiscountShare?: Amount;
}

export interface ShipmentScope {
  readonly lines: readonly ShipmentLine[];
  readonly includesShipping: boolean;
  readonly deliveryDate: IsoDate;
}

export interface MapOrderOptions {
  readonly seller: CommerceParty;
  readonly kind: "invoice" | "credit-note";
  readonly issueDate: IsoDate;
  readonly correctedInvoice?: { readonly number: string; readonly issueDate: IsoDate };
  readonly payment: {
    readonly means: PaymentMeansCode;
    readonly iban?: string;
    readonly terms?: string;
  };
  readonly ossRegistered?: boolean | undefined;
  readonly shipment?: ShipmentScope | undefined;
  readonly paidAmount?: Amount | undefined;
  readonly moneyPrecision?: number | undefined;
}

const SELLER_TIME_ZONES: Readonly<Partial<Record<CountryCode, string>>> = {
  DE: "Europe/Berlin",
  NO: "Europe/Oslo",
  DK: "Europe/Copenhagen",
  SE: "Europe/Stockholm",
  BE: "Europe/Brussels",
  NL: "Europe/Amsterdam",
};

export function issueDateInSellerTimeZone(sellerCountry: CountryCode, instant: Date): IsoDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SELLER_TIME_ZONES[sellerCountry] ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: "year" | "month" | "day"): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function minorToCents(minor: number, precision = 2): number {
  const scale = 10 ** precision;
  return Math.round((minor / scale) * 100);
}

export function minorToAmount(minor: number, precision = 2): Amount {
  const cents = minorToCents(minor, precision);
  return (cents / 100).toFixed(2);
}

export function minorToUnitPrice(minor: number, precision = 2): string {
  const scale = 10 ** precision;
  return (minor / scale).toFixed(Math.max(4, precision));
}

function centsToAmount(cents: number): Amount {
  return (cents / 100).toFixed(2);
}

function amountToCents(amount: Amount): number {
  return Math.round(Number(amount) * 100);
}

function nonEmpty(value: string | null | undefined): string | undefined {
  return value === null || value === undefined || value.trim() === "" ? undefined : value.trim();
}

function chargedVatRateOf(
  taxLines: readonly VendureTaxLineLike[] | null | undefined,
): Amount | undefined {
  if (taxLines === null || taxLines === undefined || taxLines.length === 0) {
    return undefined;
  }
  const sum = taxLines.reduce((total, line) => total + Number(line.taxRate), 0);
  return sum.toFixed(4).replace(/\.?0+$/, "");
}

function lineIncludesTax(
  order: VendureOrderLike,
  line: { readonly listPriceIncludesTax?: boolean },
): boolean {
  if (typeof line.listPriceIncludesTax === "boolean") {
    return line.listPriceIncludesTax;
  }
  return order.channels?.[0]?.pricesIncludeTax === true;
}

function netPriceFromGrossMinor(grossMinor: number, taxRate: number): number {
  return Math.round(grossMinor / (1 + taxRate / 100));
}

function grossPriceFromNetMinor(netMinor: number, taxRate: number): number {
  return Math.round(netMinor * (1 + taxRate / 100));
}

function lineTaxRate(line: { readonly taxLines?: readonly VendureTaxLineLike[] | null }): number {
  return (line.taxLines ?? []).reduce((sum, tl) => sum + Number(tl.taxRate), 0);
}

function isLinePromotion(adjustment: VendureAdjustmentLike): boolean {
  return adjustment.type === "PROMOTION";
}

function fullLinePromotionMinor(line: VendureOrderLineLike): number {
  return (line.adjustments ?? [])
    .filter((adj) => isLinePromotion(adj) && adj.amount < 0)
    .reduce((sum, adj) => sum + Math.abs(adj.amount), 0);
}

function fullLineOrderDiscountMinor(line: VendureOrderLineLike): number {
  return (line.adjustments ?? [])
    .filter((adj) => !isLinePromotion(adj) && adj.amount < 0)
    .reduce((sum, adj) => sum + Math.abs(adj.amount), 0);
}

function orderDiscountShareForUnits(
  line: VendureOrderLineLike,
  units: number,
  precision: number,
): number {
  const totalMinor = fullLineOrderDiscountMinor(line);
  if (totalMinor === 0 || units <= 0) return 0;
  const basis = Math.max(line.orderPlacedQuantity ?? line.quantity, line.quantity, 1);
  const shareMinor = Math.round((totalMinor * units) / basis);
  return minorToCents(shareMinor, precision);
}

export function buildShipmentScope(
  order: VendureOrderLike,
  fulfillment: VendureFulfillmentLike,
  invoicedBefore: readonly LineInvoicedBefore[],
  includesShipping: boolean,
  deliveryDate: IsoDate,
  precision = 2,
): ShipmentScope {
  const grouped = new Map<string, number>();
  for (const entry of fulfillment.lines ?? []) {
    const rawId = entry.orderLineId ?? entry.orderLine?.id;
    if (rawId === undefined || rawId === null || entry.quantity <= 0) continue;
    const id = String(rawId);
    grouped.set(id, (grouped.get(id) ?? 0) + entry.quantity);
  }

  const lines: ShipmentLine[] = [];
  for (const [orderLineId, shippedQty] of grouped.entries()) {
    const orderLine = order.lines.find((candidate) => String(candidate.id) === orderLineId);
    if (orderLine === undefined) {
      throw new PluginError(
        "FULFILLMENT_MISSING",
        `Fulfillment ${String(fulfillment.id)} references order line ${orderLineId} not found on order ${String(order.id)}.`,
      );
    }
    const orderedQty = Math.max(orderLine.quantity, shippedQty);
    const fullPromoCents = minorToCents(fullLinePromotionMinor(orderLine), precision);
    const fullOrderDiscountCents = minorToCents(fullLineOrderDiscountMinor(orderLine), precision);
    const before = invoicedBefore.filter((l) => l.orderLineId === orderLineId);
    const qtyBefore = before.reduce((sum, l) => sum + Number(l.quantity), 0);
    const promoBeforeCents = before.reduce(
      (sum, l) => sum + amountToCents(l.allowance ?? "0.00"),
      0,
    );
    const orderDiscountBeforeCents = before.reduce(
      (sum, l) => sum + amountToCents(l.orderDiscountShare ?? "0.00"),
      0,
    );

    const completesLine = qtyBefore + shippedQty >= orderedQty;
    const allowanceCents = completesLine
      ? Math.max(0, fullPromoCents - promoBeforeCents)
      : Math.round((fullPromoCents * shippedQty) / orderedQty);
    const orderDiscountBasis = Math.max(
      orderLine.orderPlacedQuantity ?? orderLine.quantity,
      orderedQty,
      1,
    );
    const orderDiscountCents = completesLine
      ? Math.max(0, fullOrderDiscountCents - orderDiscountBeforeCents)
      : Math.round((fullOrderDiscountCents * shippedQty) / orderDiscountBasis);

    lines.push({
      orderLineId,
      quantity: String(shippedQty),
      allowance: centsToAmount(allowanceCents),
      orderDiscountShare: centsToAmount(orderDiscountCents),
    });
  }

  return { lines, includesShipping, deliveryDate };
}

function resolveLineName(line: VendureOrderLineLike, index: number): string {
  const variantName =
    nonEmpty(line.productVariant?.name) ??
    nonEmpty(line.productVariant?.translations?.[0]?.name) ??
    nonEmpty(line.productVariant?.sku);
  return variantName ?? `Item ${index + 1}`;
}

function resolveLineAllowances(
  line: VendureOrderLineLike,
  allowanceCents: number,
): readonly CommerceLineAllowance[] | undefined {
  if (allowanceCents <= 0) return undefined;
  const labels = [
    ...new Set(
      (line.adjustments ?? [])
        .filter((adj) => isLinePromotion(adj) && adj.amount < 0)
        .map((adj) => nonEmpty(adj.description) ?? nonEmpty(adj.adjustmentSource))
        .filter((label): label is string => label !== undefined),
    ),
  ];
  return [
    {
      amount: centsToAmount(allowanceCents),
      reason: labels.length > 0 ? labels.join(", ") : "Rabatt / Discount",
    },
  ];
}

function resolveShipping(order: VendureOrderLike, precision: number): CommerceShipping | undefined {
  const methods = order.shippingLines ?? [];
  if (methods.length === 0) return undefined;

  const inclusive = methods.every((method) => lineIncludesTax(order, method));
  const netUniform = methods.every((method) => !lineIncludesTax(order, method));

  let totalCents = 0;
  for (const method of methods) {
    const rawAdjusted = Math.max(
      0,
      method.listPrice + (method.adjustments ?? []).reduce((sum, adj) => sum + adj.amount, 0),
    );
    if (inclusive || netUniform) {
      totalCents += minorToCents(rawAdjusted, precision);
    } else {
      const rate = lineTaxRate(method);
      const netMinor = lineIncludesTax(order, method)
        ? netPriceFromGrossMinor(rawAdjusted, rate)
        : rawAdjusted;
      totalCents += minorToCents(netMinor, precision);
    }
  }

  if (totalCents <= 0) return undefined;

  const names = methods
    .map((m) => nonEmpty(m.shippingMethod?.name) ?? nonEmpty(m.shippingMethod?.code))
    .filter((name): name is string => name !== undefined);
  const reason =
    names.length > 0 ? `Versand / Shipping: ${names.join(", ")}` : "Versand / Shipping";

  const rates = methods
    .map((m) => chargedVatRateOf(m.taxLines))
    .filter((r): r is Amount => r !== undefined);
  const chargedVatRate =
    rates.length === 0 ? undefined : rates.reduce((a, b) => (Number(b) > Number(a) ? b : a));

  return {
    ...(inclusive
      ? { amountInclVat: centsToAmount(totalCents) }
      : { amount: centsToAmount(totalCents) }),
    reason,
    ...(chargedVatRate === undefined ? {} : { chargedVatRate }),
  };
}

function resolveBuyerAddress(
  order: VendureOrderLike,
): VendureOrderAddressLike & { readonly countryCode: string } {
  const billing = order.billingAddress;
  const shipping = order.shippingAddress;
  const chosen = nonEmpty(billing?.countryCode) !== undefined ? billing : shipping;
  const countryCode = nonEmpty(chosen?.countryCode);
  if (chosen === null || chosen === undefined || countryCode === undefined) {
    throw new PluginError(
      "MISSING_BUYER_COUNTRY",
      `Order ${String(order.id)} has no billing or shipping address countryCode.`,
    );
  }
  return { ...chosen, countryCode };
}

function resolveDeliveryAddress(
  order: VendureOrderLike,
  fallback: VendureOrderAddressLike & { readonly countryCode: string },
): VendureOrderAddressLike & { readonly countryCode: string } {
  const shipping = order.shippingAddress;
  const countryCode = nonEmpty(shipping?.countryCode);
  if (shipping !== null && shipping !== undefined && countryCode !== undefined) {
    return { ...shipping, countryCode };
  }
  return fallback;
}

function resolveBuyerName(order: VendureOrderLike, buyerAddress: VendureOrderAddressLike): string {
  const customer = order.customer;
  const customerName = [customer?.firstName, customer?.lastName].filter(Boolean).join(" ").trim();
  const candidates = [
    buyerAddress.company,
    buyerAddress.fullName,
    customerName,
    customer?.emailAddress,
  ];
  const found = candidates.find((c) => nonEmpty(c) !== undefined);
  return nonEmpty(found) ?? "Unknown customer";
}

function resolveBuyerElectronicAddress(order: VendureOrderLike): {
  readonly electronicAddress: string | undefined;
  readonly electronicAddressScheme: EasCode | undefined;
} {
  const email = nonEmpty(order.customer?.emailAddress);
  return {
    electronicAddress: email,
    electronicAddressScheme: email === undefined ? undefined : "EM",
  };
}

function resolveRegimeOverride(order: VendureOrderLike): RegimeOverride | undefined {
  const raw = nonEmpty(order.customFields?.regimeOverride);
  if (raw === undefined) return undefined;
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as RegimeOverride;
      if (parsed !== null && typeof parsed === "object" && typeof parsed.kind === "string") {
        return parsed;
      }
    } catch (error) {
      throw new PluginError(
        "INVALID_REGIME_OVERRIDE",
        `Order ${String(order.id)} has invalid JSON in customFields.regimeOverride: ${error instanceof Error ? error.message : String(error)}.`,
      );
    }
    throw new PluginError(
      "INVALID_REGIME_OVERRIDE",
      `Order ${String(order.id)} has malformed customFields.regimeOverride object.`,
    );
  }
  if (raw === "reverse-charge" || raw === "zero-rated" || raw === "reverse-charge-cross-border") {
    return { kind: raw };
  }
  throw new PluginError(
    "INVALID_REGIME_OVERRIDE",
    `Order ${String(order.id)} has unsupported customFields.regimeOverride "${raw}".`,
  );
}

export function orderPaidInFull(order: VendureOrderLike, precision = 2): boolean {
  const totalMinor = order.totalWithTax ?? 0;
  if (totalMinor <= 0) return false;
  const paidMinor = (order.payments ?? []).reduce((sum, payment) => {
    if (payment.state !== "Settled") return sum;
    const refunded = (payment.refunds ?? [])
      .filter((r) => r.state === "Settled")
      .reduce((rSum, r) => rSum + r.total, 0);
    return sum + payment.amount - refunded;
  }, 0);
  return minorToCents(paidMinor, precision) >= minorToCents(totalMinor, precision);
}

function buildOrderLevelDiscounts(
  coveredLines: readonly {
    readonly line: VendureOrderLineLike;
    readonly orderDiscountShareCents: number;
  }[],
  uniformIncludesTax: boolean,
): readonly CommerceCharge[] | undefined {
  if (coveredLines.length === 0) return undefined;
  const totalCents = coveredLines.reduce((sum, entry) => sum + entry.orderDiscountShareCents, 0);
  if (totalCents <= 0) return undefined;

  const labels = [
    ...new Set(
      coveredLines.flatMap(({ line }) =>
        (line.adjustments ?? [])
          .filter((adj) => !isLinePromotion(adj) && adj.amount < 0)
          .map((adj) => nonEmpty(adj.description) ?? nonEmpty(adj.adjustmentSource))
          .filter((label): label is string => label !== undefined),
      ),
    ),
  ];
  const reason = labels.length > 0 ? labels.join(", ") : "Bestellrabatt / Order discount";
  const amount = centsToAmount(totalCents);
  return [uniformIncludesTax ? { amountInclVat: amount, reason } : { amount, reason }];
}

function toCommerceLine(
  order: VendureOrderLike,
  line: VendureOrderLineLike,
  index: number,
  quantity: string,
  allowanceCents: number,
  invoicedRate: string | undefined,
  precision: number,
): CommerceLine {
  const includesTax = lineIncludesTax(order, line);
  const price = minorToUnitPrice(line.listPrice, precision);
  return {
    identifier: String(index + 1),
    quantity,
    unitCode: "C62",
    ...(includesTax ? { priceInclVat: price } : { netPrice: price }),
    itemName: resolveLineName(line, index),
    chargedVatRate: chargedVatRateOf(line.taxLines),
    ...(invoicedRate === undefined ? {} : { invoicedVatRate: invoicedRate }),
    allowances: resolveLineAllowances(line, allowanceCents),
  };
}

export function mapOrderToCommerceInvoiceInput(
  order: VendureOrderLike,
  options: MapOrderOptions,
): CommerceInvoiceInput {
  const precision = options.moneyPrecision ?? 2;
  const buyerAddress = resolveBuyerAddress(order);
  const deliveryAddress = resolveDeliveryAddress(order, buyerAddress);
  const buyerCountry = buyerAddress.countryCode.toUpperCase() as CountryCode;

  const buyerVatId =
    nonEmpty(order.customFields?.vatId) ?? nonEmpty(order.customer?.customFields?.vatId);
  const buyerReference = nonEmpty(order.customFields?.buyerReference) ?? order.code;
  const buyerElectronic = resolveBuyerElectronicAddress(order);

  const shipment = options.shipment;
  const wholeOrderLines = order.lines.map((line, index) =>
    toCommerceLine(
      order,
      line,
      index,
      String(line.quantity),
      minorToCents(fullLinePromotionMinor(line), precision),
      undefined,
      precision,
    ),
  );

  const coveredEntries =
    shipment === undefined
      ? order.lines.map((line, index) => ({
          line,
          index,
          quantity: String(line.quantity),
          allowanceCents: minorToCents(fullLinePromotionMinor(line), precision),
          orderDiscountShareCents: orderDiscountShareForUnits(line, line.quantity, precision),
          invoicedRate: undefined as string | undefined,
        }))
      : shipment.lines.flatMap((sLine, index) => {
          const line = order.lines.find((candidate) => String(candidate.id) === sLine.orderLineId);
          if (line === undefined) return [];
          return [
            {
              line,
              index,
              quantity: sLine.quantity,
              allowanceCents: amountToCents(sLine.allowance),
              orderDiscountShareCents: amountToCents(sLine.orderDiscountShare),
              invoicedRate: sLine.invoicedRate,
            },
          ];
        });

  const uniformPriceBasis =
    coveredEntries.length > 0 &&
    (coveredEntries.every((e) => lineIncludesTax(order, e.line)) ||
      coveredEntries.every((e) => !lineIncludesTax(order, e.line)));
  const firstCovered = coveredEntries[0];
  const uniformIncludesTax =
    firstCovered !== undefined && lineIncludesTax(order, firstCovered.line);

  const lines = coveredEntries.map((entry) => {
    // If lines mix net and tax-inclusive bases, keep order-level discounts on each line in its own basis.
    const extraAllowance = uniformPriceBasis ? 0 : entry.orderDiscountShareCents;
    return toCommerceLine(
      order,
      entry.line,
      entry.index,
      entry.quantity,
      entry.allowanceCents + extraAllowance,
      entry.invoicedRate,
      precision,
    );
  });

  const discounts = uniformPriceBasis
    ? buildOrderLevelDiscounts(coveredEntries, uniformIncludesTax)
    : undefined;

  const wholeOrderHasOrderDiscounts = order.lines.some(
    (line) => fullLineOrderDiscountMinor(line) > 0,
  );
  const chargeSplitLinesForWholeOrder =
    shipment !== undefined && shipment.includesShipping
      ? wholeOrderLines.map((cl, idx) => {
          const orderLine = order.lines[idx];
          if (!orderLine || !wholeOrderHasOrderDiscounts) return cl;
          const odCents = orderDiscountShareForUnits(orderLine, orderLine.quantity, precision);
          if (odCents <= 0) return cl;
          return {
            ...cl,
            allowances: [
              ...(cl.allowances ?? []),
              { amount: centsToAmount(odCents), reason: "Order discount" },
            ],
          };
        })
      : undefined;

  const includesShipping = shipment?.includesShipping ?? true;
  const regimeOverride = resolveRegimeOverride(order);

  return {
    schemaVersion: 1,
    document: {
      kind: options.kind,
      issueDate: options.issueDate,
      currency: order.currencyCode.toUpperCase() as CurrencyCode,
      correctedInvoice: options.correctedInvoice,
    },
    seller: options.seller,
    buyer: {
      name: resolveBuyerName(order, buyerAddress),
      countryCode: buyerCountry,
      addressLine1: nonEmpty(buyerAddress.streetLine1),
      addressLine2: nonEmpty(buyerAddress.streetLine2),
      city: nonEmpty(buyerAddress.city) ?? "",
      postCode: nonEmpty(buyerAddress.postalCode) ?? "",
      vatIdentifier: buyerVatId,
      electronicAddress: buyerElectronic.electronicAddress,
      electronicAddressScheme: buyerElectronic.electronicAddressScheme,
    },
    lines,
    shipping: includesShipping ? resolveShipping(order, precision) : undefined,
    discounts,
    chargeSplitLines: chargeSplitLinesForWholeOrder,
    paidAmount: options.paidAmount,
    references: { buyerReference },
    payment: options.payment,
    delivery: {
      actualDeliveryDate: shipment?.deliveryDate ?? options.issueDate,
      deliverToCountryCode: deliveryAddress.countryCode.toUpperCase() as CountryCode,
      deliverToAddressLine1: nonEmpty(deliveryAddress.streetLine1),
      deliverToAddressLine2: nonEmpty(deliveryAddress.streetLine2),
      deliverToCity: nonEmpty(deliveryAddress.city),
      deliverToPostCode: nonEmpty(deliveryAddress.postalCode),
    },
    taxContext: {
      sellerCountry: options.seller.countryCode,
      sellerVatId: options.seller.vatIdentifier as string,
      buyerCountry,
      buyerVatId,
      buyerIsBusiness: Boolean(nonEmpty(buyerAddress.company) ?? buyerVatId),
      ossRegistered: options.ossRegistered ?? false,
      ossRateOverride: nonEmpty(order.customFields?.ossRateOverride),
      supplyType: regimeOverride?.kind === "reverse-charge-cross-border" ? "services" : "goods",
      regimeOverride,
    },
  };
}

function orderLineChargedMinor(
  order: VendureOrderLike,
  line: VendureOrderLineLike,
): { readonly grossMinor: number; readonly vatMinor: number } {
  if (
    typeof line.proratedLinePriceWithTax === "number" &&
    typeof line.proratedLinePrice === "number"
  ) {
    return {
      grossMinor: line.proratedLinePriceWithTax,
      vatMinor: line.proratedLinePriceWithTax - line.proratedLinePrice,
    };
  }
  const rate = lineTaxRate(line);
  const includesTax = lineIncludesTax(order, line);
  const promoAdj = (line.adjustments ?? [])
    .filter((a) => isLinePromotion(a))
    .reduce((sum, a) => sum + a.amount, 0);
  const orderAdj = (line.adjustments ?? [])
    .filter((a) => !isLinePromotion(a))
    .reduce((sum, a) => {
      const basis = Math.max(line.orderPlacedQuantity ?? line.quantity, line.quantity, 1);
      return sum + (a.amount / basis) * line.quantity;
    }, 0);
  const totalBase = Math.round(line.listPrice * line.quantity + promoAdj + orderAdj);
  const grossMinor = includesTax ? totalBase : grossPriceFromNetMinor(totalBase, rate);
  const netMinor = includesTax ? netPriceFromGrossMinor(totalBase, rate) : totalBase;
  return { grossMinor, vatMinor: grossMinor - netMinor };
}

function shippingLineChargedMinor(
  order: VendureOrderLike,
  sl: VendureShippingLineLike,
): { readonly grossMinor: number; readonly vatMinor: number } {
  if (typeof sl.discountedPriceWithTax === "number" && typeof sl.discountedPrice === "number") {
    return {
      grossMinor: sl.discountedPriceWithTax,
      vatMinor: sl.discountedPriceWithTax - sl.discountedPrice,
    };
  }
  const rate = lineTaxRate(sl);
  const includesTax = lineIncludesTax(order, sl);
  const totalBase = Math.max(
    0,
    sl.listPrice + (sl.adjustments ?? []).reduce((sum, a) => sum + a.amount, 0),
  );
  const grossMinor = includesTax ? totalBase : grossPriceFromNetMinor(totalBase, rate);
  const netMinor = includesTax ? netPriceFromGrossMinor(totalBase, rate) : totalBase;
  return { grossMinor, vatMinor: grossMinor - netMinor };
}

export function chargedForShipment(
  order: VendureOrderLike,
  shipment: ShipmentScope,
  precision = 2,
): ChargedAmounts {
  const shippingMethods = shipment.includesShipping ? (order.shippingLines ?? []) : [];
  const lineInclusiveFlags: boolean[] = [];
  let totalCents: number | null = 0;
  let vatCents: number | null = 0;
  let shippingVatCents = 0;

  for (const sLine of shipment.lines) {
    const orderLine = order.lines.find((c) => String(c.id) === sLine.orderLineId);
    if (orderLine === undefined || orderLine.quantity <= 0) {
      totalCents = null;
      vatCents = null;
      break;
    }
    lineInclusiveFlags.push(lineIncludesTax(order, orderLine));
    const lineCharged = orderLineChargedMinor(order, orderLine);
    const ratio = Number(sLine.quantity) / orderLine.quantity;
    totalCents += minorToCents(Math.round(lineCharged.grossMinor * ratio), precision);
    vatCents += minorToCents(Math.round(lineCharged.vatMinor * ratio), precision);
  }

  for (const sl of shippingMethods) {
    lineInclusiveFlags.push(lineIncludesTax(order, sl));
    if (totalCents === null || vatCents === null) break;
    const sc = shippingLineChargedMinor(order, sl);
    const gCents = minorToCents(sc.grossMinor, precision);
    const vCents = minorToCents(sc.vatMinor, precision);
    totalCents += gCents;
    vatCents += vCents;
    shippingVatCents += vCents;
  }

  const priceBasis: PriceBasis =
    lineInclusiveFlags.length === 0
      ? "net"
      : lineInclusiveFlags.every(Boolean)
        ? "gross"
        : lineInclusiveFlags.every((f) => !f)
          ? "net"
          : "mixed";

  return {
    total: totalCents,
    vat: vatCents,
    priceBasis,
    tolerance: shipment.lines.length + shippingMethods.length + 1,
    shippingVatCents,
  };
}
