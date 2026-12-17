import type {
  AmountAtRate,
  CommerceInvoiceInput,
  ReturnToCredit,
} from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { Amount, IsoDate } from "@normwerk/einvoice-model" with {
  "resolution-mode": "import",
};

function toCents(amount: Amount): number {
  const value = Number(amount);
  if (!Number.isFinite(value)) {
    throw new Error(`credit-note: "${amount}" is not an amount.`);
  }
  return Math.round(value * 100);
}

function fromCents(cents: number): Amount {
  return (cents / 100).toFixed(2);
}

export type CreditScope =
  | { readonly kind: "full" }
  | { readonly kind: "partial"; readonly gross: Amount }
  | { readonly kind: "none" };

export interface CreditScopeInput {
  readonly requested: Amount;
  readonly invoiceTotal: Amount;
  readonly creditedTotals: readonly Amount[];
  readonly tolerance: Amount;
}

export function decideCreditScope(input: CreditScopeInput): CreditScope {
  const credited = input.creditedTotals.reduce((sum, total) => sum + toCents(total), 0);
  const outstanding = toCents(input.invoiceTotal) - credited;
  if (outstanding <= 0) {
    return { kind: "none" };
  }
  const credit = Math.min(toCents(input.requested), outstanding);
  if (credit <= 0) {
    return { kind: "none" };
  }
  if (input.creditedTotals.length === 0 && credit >= outstanding - toCents(input.tolerance)) {
    return { kind: "full" };
  }
  return { kind: "partial", gross: fromCents(credit) };
}

export interface PartialCreditNoteLine {
  readonly gross: Amount;
  readonly taxRateKind: "standard" | "reduced" | "low" | undefined;
  readonly chargedVatRate: Amount | undefined;
  readonly invoicedVatRate: Amount | undefined;
  readonly label: string;
}

export function toPartialCreditNoteInput(
  input: CommerceInvoiceInput,
  lines: readonly PartialCreditNoteLine[],
  originalInvoiceNumber: string,
): CommerceInvoiceInput {
  const supplyType =
    input.taxContext.supplyType === "mixed" ? undefined : input.taxContext.supplyType;
  return {
    ...input,
    lines: lines.map((line, index) => ({
      identifier: String(index + 1),
      quantity: "1",
      unitCode: "C62",
      priceInclVat: line.gross,
      itemName: `${line.label} — Rechnung ${originalInvoiceNumber}`,
      taxRateKind: line.taxRateKind,
      chargedVatRate: line.chargedVatRate,
      invoicedVatRate: line.invoicedVatRate,
      supplyType,
    })),
    shipping: undefined,
    discounts: undefined,
    chargeSplitLines: undefined,
  };
}

export function rateKey(rate: string): string {
  return String(Number(rate));
}

function isUblXml(xml: string): boolean {
  return /<(?:Invoice|CreditNote)\b/.test(xml) || /<cbc:IssueDate>/.test(xml);
}

export function extractIssueDateFromXml(xml: string): IsoDate {
  if (isUblXml(xml)) {
    const match = /<cbc:IssueDate>(\d{4}-\d{2}-\d{2})<\/cbc:IssueDate>/.exec(xml);
    if (match?.[1] !== undefined) return match[1];
  } else {
    const match = /<udt:DateTimeString[^>]*format="102"[^>]*>(\d{8})<\/udt:DateTimeString>/.exec(
      xml,
    );
    if (match?.[1] !== undefined) {
      const ymd = match[1];
      return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
    }
  }
  throw new Error("extractIssueDateFromXml: no IssueDate found in XML.");
}

export function extractDeliveryDateFromXml(xml: string): IsoDate | undefined {
  if (isUblXml(xml)) {
    const match =
      /<cac:Delivery>[\s\S]*?<cbc:ActualDeliveryDate>(\d{4}-\d{2}-\d{2})<\/cbc:ActualDeliveryDate>/.exec(
        xml,
      );
    return match?.[1];
  }
  const match =
    /<ram:ActualDeliverySupplyChainEvent>[\s\S]*?<udt:DateTimeString[^>]*format="102"[^>]*>(\d{8})<\/udt:DateTimeString>/.exec(
      xml,
    );
  if (match?.[1] === undefined) return undefined;
  const ymd = match[1];
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

export function extractGrandTotalFromXml(xml: string): Amount {
  if (isUblXml(xml)) {
    const match = /<cbc:TaxInclusiveAmount[^>]*>(\d+(?:\.\d+)?)<\/cbc:TaxInclusiveAmount>/.exec(
      xml,
    );
    if (match?.[1] !== undefined) return match[1];
  } else {
    const match = /<ram:GrandTotalAmount[^>]*>(\d+(?:\.\d+)?)<\/ram:GrandTotalAmount>/.exec(xml);
    if (match?.[1] !== undefined) return match[1];
  }
  throw new Error("extractGrandTotalFromXml: no grand total found in XML.");
}

export function extractGrossByRateFromXml(xml: string): readonly AmountAtRate[] {
  if (isUblXml(xml)) {
    const groups =
      xml.match(/<cac:TaxSubtotal>(?:(?!<\/cac:TaxSubtotal>)[\s\S])*<\/cac:TaxSubtotal>/g) ?? [];
    const byRate = new Map<string, number>();
    for (const group of groups) {
      const basis = /<cbc:TaxableAmount[^>]*>(\d+(?:\.\d+)?)<\/cbc:TaxableAmount>/.exec(group);
      const tax = /<cbc:TaxAmount[^>]*>(\d+(?:\.\d+)?)<\/cbc:TaxAmount>/.exec(group);
      if (basis === null || tax === null) continue;
      const rate = /<cbc:Percent>(\d+(?:\.\d+)?)<\/cbc:Percent>/.exec(group);
      const key = rateKey(rate?.[1] ?? "0");
      byRate.set(
        key,
        (byRate.get(key) ?? 0) + toCents(basis[1] as string) + toCents(tax[1] as string),
      );
    }
    if (byRate.size === 0) {
      throw new Error("extractGrossByRateFromXml: no UBL VAT breakdown (cac:TaxSubtotal) found.");
    }
    return [...byRate.entries()].map(([rate, cents]) => ({ rate, gross: fromCents(cents) }));
  }

  const groups =
    xml.match(
      /<ram:ApplicableTradeTax>(?:(?!<\/ram:ApplicableTradeTax>)[\s\S])*<\/ram:ApplicableTradeTax>/g,
    ) ?? [];
  const byRate = new Map<string, number>();
  for (const group of groups) {
    const tax = /<ram:CalculatedAmount[^>]*>(\d+(?:\.\d+)?)<\/ram:CalculatedAmount>/.exec(group);
    const basis = /<ram:BasisAmount[^>]*>(\d+(?:\.\d+)?)<\/ram:BasisAmount>/.exec(group);
    if (tax === null || basis === null) continue;
    const rate = /<ram:RateApplicablePercent>(\d+(?:\.\d+)?)<\/ram:RateApplicablePercent>/.exec(
      group,
    );
    const key = rateKey(rate?.[1] ?? "0");
    byRate.set(
      key,
      (byRate.get(key) ?? 0) + toCents(basis[1] as string) + toCents(tax[1] as string),
    );
  }
  if (byRate.size === 0) {
    throw new Error(
      "extractGrossByRateFromXml: no CII VAT breakdown (ram:ApplicableTradeTax) found.",
    );
  }
  return [...byRate.entries()].map(([rate, cents]) => ({ rate, gross: fromCents(cents) }));
}

export interface InvoicedLineValue {
  readonly orderLineId: string;
  readonly rate: string;
  readonly quantity: string;
  readonly gross: string;
  readonly allowance?: string;
  readonly orderDiscountShare?: string;
}

export function invoicedLineValues(
  items: readonly {
    readonly orderLineId: string;
    readonly allowance?: string;
    readonly orderDiscountShare?: string;
  }[],
  lines: readonly {
    readonly quantity: string;
    readonly netAmount: string;
    readonly vat: { readonly rate?: string | undefined };
  }[],
): readonly InvoicedLineValue[] {
  return items.flatMap((item, index) => {
    const line = lines[index];
    if (line === undefined) return [];
    const rate = rateKey(line.vat.rate ?? "0");
    const gross = Math.round((toCents(line.netAmount) * (100 + Number(rate))) / 100);
    return [
      {
        orderLineId: item.orderLineId,
        rate,
        quantity: line.quantity,
        gross: fromCents(gross),
        ...(item.allowance === undefined ? {} : { allowance: item.allowance }),
        ...(item.orderDiscountShare === undefined
          ? {}
          : { orderDiscountShare: item.orderDiscountShare }),
      },
    ];
  });
}

export interface VendureRefundLineLike {
  readonly orderLineId?: string | number | null;
  readonly orderLine?: { readonly id?: string | number | null } | null;
  readonly quantity: number;
}

export function refundLinesToCredit(
  refundId: string,
  refundLines: readonly VendureRefundLineLike[],
  invoiced: readonly InvoicedLineValue[],
): readonly ReturnToCredit[] {
  const linesById = new Map(invoiced.map((line) => [line.orderLineId, line] as const));
  const byRate = new Map<string, number>();

  for (const refundLine of refundLines) {
    const rawId = refundLine.orderLineId ?? refundLine.orderLine?.id;
    if (rawId === undefined || rawId === null || refundLine.quantity <= 0) continue;
    const invoicedLine = linesById.get(String(rawId));
    const invoicedQty = Number(invoicedLine?.quantity ?? 0);
    if (invoicedLine === undefined || invoicedQty <= 0) continue;
    const valueCents = Math.round(
      (toCents(invoicedLine.gross) * refundLine.quantity) / invoicedQty,
    );
    if (valueCents <= 0) continue;
    byRate.set(invoicedLine.rate, (byRate.get(invoicedLine.rate) ?? 0) + valueCents);
  }

  if (byRate.size === 0) {
    return [];
  }
  return [
    {
      id: refundId,
      byRate: [...byRate.entries()].map(([rate, cents]) => ({
        rate,
        gross: fromCents(cents),
      })),
    },
  ];
}
