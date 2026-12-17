import type { Amount } from "@normwerk/einvoice-model" with {
  "resolution-mode": "import",
};

export type PriceBasis = "net" | "gross" | "mixed";

export type InvoiceNoticeCode = "VAT_OVERCHARGED" | "VAT_DIFFERS_FROM_PLATFORM";

export type InvoiceBlockCode =
  "INVOICE_VAT_ABOVE_CHARGED" | "INVOICE_TOTAL_MISMATCH" | "CHARGED_TOTALS_MISSING";

export interface ChargedComparison {
  readonly charged: Amount | null;
  readonly chargedVat: Amount | null;
  readonly invoiced: Amount;
  readonly invoicedVat: Amount;
  readonly priceBasis: PriceBasis;
}

export type InvoiceNoticeCause = "shipping-split-across-rates";

export interface InvoiceNotice extends ChargedComparison {
  readonly code: InvoiceNoticeCode;
  readonly refundDue: Amount;
  readonly cause: InvoiceNoticeCause | null;
}

export interface InvoiceBlock extends ChargedComparison {
  readonly code: InvoiceBlockCode;
}

export type ChargedReconciliation =
  | { readonly outcome: "match" }
  | { readonly outcome: "notice"; readonly notice: InvoiceNotice }
  | { readonly outcome: "block"; readonly block: InvoiceBlock };

export interface InvoiceForReconciliation {
  readonly totals: {
    readonly totalAmountWithVat: Amount;
    readonly totalVatAmount?: Amount | undefined;
  };
  readonly documentLevelCharges?:
    readonly { readonly amount: Amount; readonly vatRate?: Amount | undefined }[] | undefined;
}

export interface ChargedAmounts {
  readonly total: number | null;
  readonly vat: number | null;
  readonly priceBasis: PriceBasis;
  readonly tolerance: number;
  readonly shippingVatCents: number;
}

function toCents(value: string | number): number {
  return Math.round(Number(value) * 100);
}

function toAmountFromCents(cents: number): Amount {
  return (cents / 100).toFixed(2);
}

function shippingSplitCause(
  shippingVatCents: number,
  invoice: InvoiceForReconciliation,
  vatDifference: number,
  tolerance: number,
): InvoiceNoticeCause | null {
  const charges = invoice.documentLevelCharges ?? [];
  if (new Set(charges.map((charge) => Number(charge.vatRate ?? 0))).size < 2) {
    return null;
  }
  const invoiceShippingVat = charges.reduce(
    (sum, charge) => sum + Math.round((toCents(charge.amount) * Number(charge.vatRate ?? 0)) / 100),
    0,
  );
  return Math.abs(shippingVatCents - invoiceShippingVat - vatDifference) <= tolerance
    ? "shipping-split-across-rates"
    : null;
}

export function reconcileWithCharged(
  invoice: InvoiceForReconciliation,
  chargedAmounts: ChargedAmounts,
): ChargedReconciliation {
  const { priceBasis, tolerance, shippingVatCents } = chargedAmounts;
  const invoiced = toCents(invoice.totals.totalAmountWithVat);
  const invoicedVat = toCents(invoice.totals.totalVatAmount ?? "0");

  if (chargedAmounts.total === null || chargedAmounts.vat === null) {
    return {
      outcome: "block",
      block: {
        code: "CHARGED_TOTALS_MISSING",
        charged: chargedAmounts.total === null ? null : toAmountFromCents(chargedAmounts.total),
        chargedVat: chargedAmounts.vat === null ? null : toAmountFromCents(chargedAmounts.vat),
        invoiced: toAmountFromCents(invoiced),
        invoicedVat: toAmountFromCents(invoicedVat),
        priceBasis,
      },
    };
  }

  const charged = chargedAmounts.total;
  const chargedVat = chargedAmounts.vat;
  const comparison: ChargedComparison = {
    charged: toAmountFromCents(charged),
    chargedVat: toAmountFromCents(chargedVat),
    invoiced: toAmountFromCents(invoiced),
    invoicedVat: toAmountFromCents(invoicedVat),
    priceBasis,
  };

  const vatDifference = chargedVat - invoicedVat;
  const totalDifference = charged - invoiced;
  const within = (value: number): boolean => Math.abs(value) <= tolerance;

  if (within(vatDifference) && within(totalDifference)) {
    return { outcome: "match" };
  }
  if (priceBasis === "gross" && within(totalDifference)) {
    return {
      outcome: "notice",
      notice: {
        ...comparison,
        code: "VAT_DIFFERS_FROM_PLATFORM",
        refundDue: "0.00",
        cause: shippingSplitCause(shippingVatCents, invoice, vatDifference, tolerance),
      },
    };
  }
  if (
    priceBasis === "net" &&
    vatDifference > tolerance &&
    within(totalDifference - vatDifference)
  ) {
    return {
      outcome: "notice",
      notice: {
        ...comparison,
        code: "VAT_OVERCHARGED",
        refundDue: toAmountFromCents(totalDifference),
        cause: shippingSplitCause(shippingVatCents, invoice, vatDifference, tolerance),
      },
    };
  }
  return {
    outcome: "block",
    block: {
      ...comparison,
      code: vatDifference < -tolerance ? "INVOICE_VAT_ABOVE_CHARGED" : "INVOICE_TOTAL_MISMATCH",
    },
  };
}

export function describeChargedReconciliation(result: InvoiceNotice | InvoiceBlock): string {
  const { charged, chargedVat, invoiced, invoicedVat } = result;
  const because =
    "cause" in result && result.cause === "shipping-split-across-rates"
      ? "The e-invoice splits shipping across the order's VAT rates; Vendure taxes it at one rate. "
      : "";
  switch (result.code) {
    case "VAT_OVERCHARGED":
      return (
        because +
        `Vendure charged ${charged} including ${chargedVat} VAT; the e-invoice states ${invoiced} ` +
        `including ${invoicedVat} VAT. The buyer overpaid ${result.refundDue} — refund ` +
        "them the difference."
      );
    case "VAT_DIFFERS_FROM_PLATFORM":
      return (
        because +
        `The buyer paid ${charged}, the e-invoice total. Vendure counts ${chargedVat} of it as VAT, ` +
        `while the e-invoice states ${invoicedVat} VAT. Take VAT from the e-invoices and check ` +
        "your Vendure tax rates."
      );
    case "INVOICE_VAT_ABOVE_CHARGED":
      return (
        `Not issued: the e-invoice would state ${invoicedVat} VAT (total ${invoiced}), more than the ` +
        `${chargedVat} VAT Vendure charged (total ${charged}) — VAT stated on an invoice is owed ` +
        "(§14c UStG). Check Vendure tax settings for this order and retry."
      );
    case "INVOICE_TOTAL_MISMATCH":
      return (
        `Not issued: the e-invoice total ${invoiced} (VAT ${invoicedVat}) does not match what Vendure ` +
        `charged, ${charged} (VAT ${chargedVat})` +
        (result.priceBasis === "mixed" ? " — the order mixes net and tax-inclusive prices." : ".")
      );
    case "CHARGED_TOTALS_MISSING":
      return (
        "Not issued: Vendure did not provide order or VAT totals to check the e-invoice " +
        `(total ${invoiced}, VAT ${invoicedVat}) against.`
      );
  }
}
