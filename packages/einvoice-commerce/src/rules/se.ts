/**
 * Swedish-seller VAT category and line-rate rules (Mervärdesskattelag 2023:200 + SFS 2026:118, EU;
 * `docs/tax-semantics-se.md`). Pure, synchronous functions (ADR-001).
 */
import type { IsoDate } from "@normwerk/einvoice-model";
import {
  SE_VAT_RATE_PERIODS,
  SE_VAT_RATES_FROM,
  swedishVatRatesOn,
  type SwedishVatRatePeriod,
} from "../se-vat-rates.js";
import type { TaxContext, TaxDecision, VatIdEvidence } from "../types.js";
import {
  decideEuVatCategory,
  resolveJurisdictionLineRate,
  type EuJurisdictionRuleConfig,
  type RateTablePeriod,
  type TaxRateKind,
} from "./shared.js";

const CURRENT_SE_VAT_RATES = SE_VAT_RATE_PERIODS[0] as SwedishVatRatePeriod;

/** 9 kap. 2 § ML (2023:200): standard VAT rate (25%). */
export const SE_STANDARD_RATE = CURRENT_SE_VAT_RATES.standard;
/** 9 kap. 3–7 §§ ML (2023:200): reduced VAT rate (12%). */
export const SE_REDUCED_RATE = CURRENT_SE_VAT_RATES.reduced;
/** 9 kap. 8–19 §§ ML (2023:200 + SFS 2026:118): low VAT rate (6%). */
export const SE_LOW_RATE = CURRENT_SE_VAT_RATES.low;

const SE_CONFIG: EuJurisdictionRuleConfig = {
  sellerCountry: "SE",
  docName: "docs/tax-semantics-se.md",
  rulePrefix: "tax-semantics-se",
  domesticStatute: "Mervärdesskattelag (2023:200) 9 kap.",
  intraEuExemptionText:
    "Unionsintern försäljning av varor (10 kap. 42–43 §§ ML) / Intra-Community supply",
  intraEuStatute: "10 kap. 42–43 §§ ML, Art. 138(1) VAT Directive",
  exportExemptionText: "Export av varor utanför EU (10 kap. 64 § ML) / Export outside the EU",
  exportStatute: "10 kap. 64 § ML",
  domesticReverseChargeText: "Omvänd skattskyldighet (16 kap. 10–16 §§ ML) / Reverse charge",
  domesticReverseChargeStatute: "16 kap. 10–16 §§ ML",
  crossBorderReverseChargeText:
    "Omvänd skattskyldighet (6 kap. 33 § ML / Art. 44+196 VAT Directive) / Reverse charge",
  crossBorderReverseChargeStatute: "6 kap. 33 § ML / Art. 44+196 VAT Directive",
  exemptStatute: "10 kap. 4–41 §§ ML",
  ossStatute: "22 kap. ML / Art. 33 VAT Directive",
  ossServiceFallbackStatute: "6 kap. ML",
  allowedOssRates: ["25", "12", "6"],
};

function toRatePeriod(period: SwedishVatRatePeriod): RateTablePeriod {
  return {
    from: period.from,
    to: period.to,
    rates: { standard: period.standard, reduced: period.reduced, low: period.low },
  };
}

const SE_ALL_PERIODS: readonly RateTablePeriod[] = SE_VAT_RATE_PERIODS.map(toRatePeriod);
const SE_CURRENT_PERIOD: RateTablePeriod = SE_ALL_PERIODS[0] as RateTablePeriod;

export function decideSwedishVatCategory(
  context: TaxContext,
  vatIdEvidence?: VatIdEvidence,
): TaxDecision {
  return decideEuVatCategory(SE_CONFIG, context, vatIdEvidence);
}

export function resolveSwedishLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
  supplyDate?: IsoDate | undefined,
): string {
  return resolveJurisdictionLineRate(
    {
      jurisdictionName: "Sweden",
      rulePrefix: "tax-semantics-se",
      currentPeriod: SE_CURRENT_PERIOD,
      periodOnDate: (date) => {
        const period = swedishVatRatesOn(date);
        return period === undefined ? undefined : toRatePeriod(period);
      },
      allPeriods: SE_ALL_PERIODS,
      ratesFrom: SE_VAT_RATES_FROM,
    },
    decision,
    context,
    taxRateKind,
    chargedVatRate,
    supplyDate,
  );
}
