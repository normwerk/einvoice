/**
 * German-seller VAT category and line-rate rules (`docs/tax-semantics.md` rows 1–13).
 * Pure, synchronous functions (ADR-001). Dispatched from `../tax-rules.ts`.
 */
import type { IsoDate } from "@normwerk/einvoice-model";
import {
  DE_VAT_RATE_PERIODS,
  DE_VAT_RATES_FROM,
  germanVatRatesOn,
  type GermanVatRatePeriod,
} from "../de-vat-rates.js";
import type { TaxContext, TaxDecision, VatIdEvidence } from "../types.js";
import {
  decideEuVatCategory,
  resolveJurisdictionLineRate,
  type EuJurisdictionRuleConfig,
  type RateTablePeriod,
  type TaxRateKind,
} from "./shared.js";

const CURRENT_DE_VAT_RATES = DE_VAT_RATE_PERIODS[
  DE_VAT_RATE_PERIODS.length - 1
] as GermanVatRatePeriod;

/** UStG §12 Abs. 1 as it stands — docs/tax-semantics.md row 1. */
export const DE_STANDARD_RATE = CURRENT_DE_VAT_RATES.standard;
/** UStG §12 Abs. 2 Nr. 1 + Anlage 2 as it stands — docs/tax-semantics.md row 2. */
export const DE_REDUCED_RATE = CURRENT_DE_VAT_RATES.reduced;

const DE_CONFIG: EuJurisdictionRuleConfig = {
  sellerCountry: "DE",
  docName: "docs/tax-semantics.md",
  rulePrefix: "tax-semantics",
  domesticStatute: "UStG §12",
  intraEuExemptionText:
    "Innergemeinschaftliche Lieferung (§4 Nr. 1b, §6a UStG) / Intra-Community supply",
  intraEuStatute: "§6a Abs. 1 Nr. 4 UStG, Art. 138(1) VAT Directive",
  exportExemptionText: "Ausfuhrlieferung (§4 Nr. 1a, §6 UStG) / Export outside the EU",
  exportStatute: "§4 Nr. 1a, §6 UStG",
  domesticReverseChargeText:
    "Steuerschuldnerschaft des Leistungsempfängers (§13b UStG) / Reverse charge",
  domesticReverseChargeStatute: "§13b UStG",
  crossBorderReverseChargeText:
    "Steuerschuldnerschaft des Leistungsempfängers (§3a Abs. 2 UStG / Art. 44+196 VAT Directive) / Reverse charge",
  crossBorderReverseChargeStatute: "§3a Abs. 2 UStG / Art. 44+196 VAT Directive",
  exemptStatute: "UStG §4, case-by-case",
  ossStatute: "Art. 33 VAT Directive",
  ossServiceFallbackStatute: "§3a Abs. 1 / §3a Abs. 5 UStG",
};

function toRatePeriod(period: GermanVatRatePeriod): RateTablePeriod {
  return {
    from: period.from,
    to: period.to,
    rates: { standard: period.standard, reduced: period.reduced },
  };
}

const DE_ALL_PERIODS: readonly RateTablePeriod[] = DE_VAT_RATE_PERIODS.map(toRatePeriod);
const DE_CURRENT_PERIOD: RateTablePeriod = DE_ALL_PERIODS[
  DE_ALL_PERIODS.length - 1
] as RateTablePeriod;

export function decideGermanVatCategory(
  context: TaxContext,
  vatIdEvidence?: VatIdEvidence,
): TaxDecision {
  return decideEuVatCategory(DE_CONFIG, context, vatIdEvidence);
}

export function resolveGermanLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
  supplyDate?: IsoDate | undefined,
): string {
  return resolveJurisdictionLineRate(
    {
      jurisdictionName: "Germany",
      rulePrefix: "tax-semantics",
      currentPeriod: DE_CURRENT_PERIOD,
      periodOnDate: (date) => {
        const period = germanVatRatesOn(date);
        return period === undefined ? undefined : toRatePeriod(period);
      },
      allPeriods: DE_ALL_PERIODS,
      ratesFrom: DE_VAT_RATES_FROM,
    },
    decision,
    context,
    taxRateKind,
    chargedVatRate,
    supplyDate,
  );
}
