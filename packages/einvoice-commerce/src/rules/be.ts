/**
 * Belgian-seller VAT category and line-rate rules (WBTW / CTVA + KB nr. 20, EU;
 * `docs/tax-semantics-be.md`). Pure, synchronous functions (ADR-001).
 */
import type { TaxContext, TaxDecision, VatIdEvidence } from "../types.js";
import {
  decideEuVatCategory,
  resolveJurisdictionLineRate,
  type EuJurisdictionRuleConfig,
  type RateTablePeriod,
  type TaxRateKind,
} from "./shared.js";

/** Art. 37 WBTW + Art. 1 KB nr. 20: standard VAT rate (21%). */
export const BE_STANDARD_RATE = "21";
/** Art. 37 WBTW + Art. 1 KB nr. 20 Tabel B: reduced VAT rate (12%, incl. restaurants/social housing & 2026-03-01 accommodation). */
export const BE_REDUCED_RATE = "12";
/** Art. 37 WBTW + Art. 1 KB nr. 20 Tabel A: low VAT rate (6%). */
export const BE_LOW_RATE = "6";

const BE_CURRENT_PERIOD: RateTablePeriod = {
  from: "1996-01-01",
  rates: {
    standard: BE_STANDARD_RATE,
    reduced: BE_REDUCED_RATE,
    low: BE_LOW_RATE,
  },
};

const BE_CONFIG: EuJurisdictionRuleConfig = {
  sellerCountry: "BE",
  docName: "docs/tax-semantics-be.md",
  rulePrefix: "tax-semantics-be",
  domesticStatute: "Art. 37 WBTW / KB nr. 20",
  intraEuExemptionText:
    "Intracommunautaire levering (art. 39bis WBTW) / Livraison intracommunautaire (art. 39bis CTVA) / Intra-Community supply",
  intraEuStatute: "Art. 39bis WBTW, Art. 138(1) VAT Directive",
  exportExemptionText:
    "Uitvoer buiten de EU (art. 39 WBTW) / Exportation hors UE (art. 39 CTVA) / Export outside the EU",
  exportStatute: "Art. 39 WBTW",
  domesticReverseChargeText:
    "Btw verlegd (art. 51 § 2 WBTW / KB nr. 1 art. 20) / Autoliquidation (art. 51 § 2 CTVA) / Reverse charge",
  domesticReverseChargeStatute: "Art. 51 § 2 WBTW / KB nr. 1",
  crossBorderReverseChargeText:
    "Btw verlegd (art. 21 § 2 WBTW / Art. 44+196 VAT Directive) / Autoliquidation (art. 21 § 2 CTVA) / Reverse charge",
  crossBorderReverseChargeStatute: "Art. 21 § 2 WBTW / Art. 44+196 VAT Directive",
  exemptStatute: "Art. 44 WBTW",
  ossStatute: "Art. 58quater WBTW / Art. 33 VAT Directive",
  ossServiceFallbackStatute: "Art. 21bis WBTW",
};

export function decideBelgianVatCategory(
  context: TaxContext,
  vatIdEvidence?: VatIdEvidence,
): TaxDecision {
  return decideEuVatCategory(BE_CONFIG, context, vatIdEvidence);
}

export function resolveBelgianLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
): string {
  return resolveJurisdictionLineRate(
    {
      jurisdictionName: "Belgium",
      rulePrefix: "tax-semantics-be",
      currentPeriod: BE_CURRENT_PERIOD,
    },
    decision,
    context,
    taxRateKind,
    chargedVatRate,
  );
}
