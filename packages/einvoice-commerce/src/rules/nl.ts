/**
 * Dutch-seller VAT category and line-rate rules (Wet OB 1968, EU;
 * `docs/tax-semantics-nl.md`). Pure, synchronous functions (ADR-001).
 */
import type { TaxContext, TaxDecision, VatIdEvidence } from "../types.js";
import {
  decideEuVatCategory,
  resolveJurisdictionLineRate,
  type EuJurisdictionRuleConfig,
  type RateTablePeriod,
  type TaxRateKind,
} from "./shared.js";

/** Art. 9 lid 1 Wet OB 1968: standard VAT rate (21%). */
export const NL_STANDARD_RATE = "21";
/** Art. 9 lid 2 onder a + Tabel I Wet OB 1968: reduced VAT rate (9%). */
export const NL_REDUCED_RATE = "9";

const NL_CURRENT_PERIOD: RateTablePeriod = {
  from: "2019-01-01",
  rates: {
    standard: NL_STANDARD_RATE,
    reduced: NL_REDUCED_RATE,
  },
};

const NL_CONFIG: EuJurisdictionRuleConfig = {
  sellerCountry: "NL",
  docName: "docs/tax-semantics-nl.md",
  rulePrefix: "tax-semantics-nl",
  domesticStatute: "Art. 9 Wet OB 1968",
  intraEuExemptionText:
    "Intracommunautaire levering (Tabel II onderdeel a post 6 Wet OB 1968) / Intra-Community supply",
  intraEuStatute: "Tabel II onderdeel a post 6 Wet OB 1968, Art. 138(1) VAT Directive",
  exportExemptionText:
    "Uitvoer buiten de EU (Tabel II onderdeel a post 2 Wet OB 1968) / Export outside the EU",
  exportStatute: "Tabel II onderdeel a post 2 Wet OB 1968",
  domesticReverseChargeText:
    "Btw verlegd (art. 12 lid 5 Wet OB 1968 / art. 24ba-24bb Uitvoeringsbesluit OB 1968) / Reverse charge",
  domesticReverseChargeStatute:
    "Art. 12 lid 5 Wet OB 1968 / Art. 24ba–24bb Uitvoeringsbesluit OB 1968",
  crossBorderReverseChargeText:
    "Btw verlegd (art. 6 lid 1 Wet OB 1968 / Art. 44+196 VAT Directive) / Reverse charge",
  crossBorderReverseChargeStatute: "Art. 6 lid 1 Wet OB 1968 / Art. 44+196 VAT Directive",
  exemptStatute: "Art. 11 Wet OB 1968",
  ossStatute: "Art. 28sd–28se Wet OB 1968 / Art. 33 VAT Directive",
  ossServiceFallbackStatute: "Art. 6–6j Wet OB 1968",
};

export function decideDutchVatCategory(
  context: TaxContext,
  vatIdEvidence?: VatIdEvidence,
): TaxDecision {
  return decideEuVatCategory(NL_CONFIG, context, vatIdEvidence);
}

export function resolveDutchLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
): string {
  return resolveJurisdictionLineRate(
    {
      jurisdictionName: "the Netherlands",
      rulePrefix: "tax-semantics-nl",
      currentPeriod: NL_CURRENT_PERIOD,
    },
    decision,
    context,
    taxRateKind,
    chargedVatRate,
  );
}
