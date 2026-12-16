/**
 * Danish-seller VAT category and line-rate rules (momsloven LBK 209, EU; `docs/tax-semantics-dk.md`).
 * Pure, synchronous functions (ADR-001).
 */
import type { TaxContext, TaxDecision, VatIdEvidence } from "../types.js";
import {
  decideEuVatCategory,
  resolveJurisdictionLineRate,
  type EuJurisdictionRuleConfig,
  type RateTablePeriod,
  type TaxRateKind,
} from "./shared.js";

/** momsloven § 33: single standard VAT rate (25%). */
export const DK_STANDARD_RATE = "25";

const DK_CURRENT_PERIOD: RateTablePeriod = {
  from: "1992-01-01",
  rates: { standard: DK_STANDARD_RATE },
};

const DK_CONFIG: EuJurisdictionRuleConfig = {
  sellerCountry: "DK",
  docName: "docs/tax-semantics-dk.md",
  rulePrefix: "tax-semantics-dk",
  domesticStatute: "momsloven § 33",
  intraEuExemptionText:
    "Levering af varer til andre EU-lande (momsloven § 34, stk. 1, nr. 1) / Intra-Community supply",
  intraEuStatute: "momsloven § 34(1) nr. 1, Art. 138(1) VAT Directive",
  exportExemptionText:
    "Udførsel af varer til steder uden for EU (momsloven § 34, stk. 1, nr. 5) / Export outside the EU",
  exportStatute: "momsloven § 34(1) nr. 5",
  domesticReverseChargeText: "Omvendt betalingspligt (momsloven § 46, stk. 1) / Reverse charge",
  domesticReverseChargeStatute: "momsloven § 46(1)",
  crossBorderReverseChargeText:
    "Omvendt betalingspligt (momsloven § 16, stk. 1 / Art. 44+196 VAT Directive) / Reverse charge",
  crossBorderReverseChargeStatute: "momsloven § 16(1) / Art. 44+196 VAT Directive",
  exemptStatute: "momsloven § 13",
  ossStatute: "momsloven § 66 / Art. 33 VAT Directive",
  ossServiceFallbackStatute: "momsloven § 16 / § 21c",
};

export function decideDanishVatCategory(
  context: TaxContext,
  vatIdEvidence?: VatIdEvidence,
): TaxDecision {
  return decideEuVatCategory(DK_CONFIG, context, vatIdEvidence);
}

export function resolveDanishLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
): string {
  return resolveJurisdictionLineRate(
    {
      jurisdictionName: "Denmark",
      rulePrefix: "tax-semantics-dk",
      currentPeriod: DK_CURRENT_PERIOD,
    },
    decision,
    context,
    taxRateKind,
    chargedVatRate,
  );
}
