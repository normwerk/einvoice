/**
 * Norwegian-seller VAT category and line-rate rules (merverdiavgiftsloven, non-EU EEA;
 * `docs/tax-semantics-no.md`). Pure, synchronous functions (ADR-001).
 */
import { EU_MEMBER_STATES } from "../supported-jurisdictions.js";
import type { TaxContext, TaxDecision } from "../types.js";
import {
  DOCUMENT_SCOPE,
  MixedSupplyCrossBorderError,
  TaxRuleError,
  decideDomesticOverrides,
  resolveJurisdictionLineRate,
  type RateTablePeriod,
  type TaxRateKind,
} from "./shared.js";

/** mval. § 5-1: standard MVA rate (25%). */
export const NO_STANDARD_RATE = "25";
/** mval. § 5-2 (food/beverages) and § 5-12 (water/sewage from 2025-07-01): reduced MVA rate (15%). */
export const NO_REDUCED_RATE = "15";
/** mval. §§ 5-3..5-6, 5-9..5-11: low MVA rate (12%). */
export const NO_LOW_RATE = "12";

const NO_CURRENT_PERIOD: RateTablePeriod = {
  from: "2001-01-01",
  rates: {
    standard: NO_STANDARD_RATE,
    reduced: NO_REDUCED_RATE,
    low: NO_LOW_RATE,
  },
};

const NO_CROSS_BORDER_REVERSE_CHARGE_TEXT =
  "Utførsel av tjenester (mval. § 6-22 annet ledd) / Reverse charge";

export function decideNorwegianVatCategory(context: TaxContext): TaxDecision {
  const override = context.regimeOverride;

  if (override?.kind === "intra-eu-confirmed") {
    throw new TaxRuleError(
      "OVERRIDE_OUT_OF_SCOPE",
      "intra-eu-confirmed override is for EU intra-Community supplies (category K) only — Norway is " +
        "outside the EU VAT area (cross-border supplies of goods from Norway are exports, category G).",
      "tax-semantics-no#3",
    );
  }

  const domesticOverride = decideDomesticOverrides(
    context,
    "tax-semantics-no",
    "mval. Kap. 3",
    "mval. § 11-1 (2),(3)",
    "Snudd avregning (mval. § 11-1) / Reverse charge",
    'cross-border B2B services use regimeOverride: { kind: "reverse-charge-cross-border" } (mval. § 6-22 (2)).',
  );
  if (domesticOverride !== undefined) return domesticOverride;

  const isCrossBorder = context.buyerCountry !== "NO";

  if (override?.kind === "reverse-charge-cross-border") {
    if (!isCrossBorder || !context.buyerIsBusiness || context.supplyType !== "services") {
      throw new TaxRuleError(
        "OVERRIDE_OUT_OF_SCOPE",
        "reverse-charge-cross-border override given outside its scope — for a Norwegian seller this " +
          "applies to cross-border B2B services only (mval. § 6-22 (2)).",
        "tax-semantics-no#7",
      );
    }
    return {
      ruleId: "tax-semantics-no#7",
      categoryCode: "AE",
      exemptionReasonCode: "VATEX-EU-AE",
      exemptionReasonText: override.reasonText ?? NO_CROSS_BORDER_REVERSE_CHARGE_TEXT,
      reasoning: `Cross-border B2B service from Norway to ${context.buyerCountry} (mval. § 6-22 (2)), explicit override.`,
      scope: DOCUMENT_SCOPE,
    };
  }

  if (isCrossBorder && context.supplyType === "mixed") {
    throw new MixedSupplyCrossBorderError("tax-semantics-no#8");
  }

  // Cross-border B2B services (mval. § 6-22 (2)): refuse without explicit override.
  if (isCrossBorder && context.buyerIsBusiness && context.supplyType === "services") {
    if (EU_MEMBER_STATES.has(context.buyerCountry)) {
      throw new TaxRuleError(
        "CROSS_BORDER_SERVICE_UNDECLARED",
        `NO→EU B2B service to ${context.buyerCountry} (mval. § 6-22 (2)) requires an explicit declaration — ` +
          `declare regimeOverride: { kind: "reverse-charge-cross-border" } rather than guessing.`,
        "tax-semantics-no#7",
      );
    }
    throw new TaxRuleError(
      "NON_EU_SERVICE_UNSUPPORTED",
      `NO→non-EU B2B service to ${context.buyerCountry} (mval. § 6-22 (2)) is not inferred without an ` +
        `explicit declaration — refusing rather than guessing.`,
      "tax-semantics-no#7",
    );
  }

  // Cross-border goods (NO -> EU and NO -> non-EU): Norway is outside the EU VAT area, so both are exports (G).
  if (isCrossBorder && context.supplyType !== "services") {
    return {
      ruleId: "tax-semantics-no#3",
      categoryCode: "G",
      exemptionReasonCode: "VATEX-EU-G",
      exemptionReasonText: "Utførsel av varer (mval. § 6-21) / Export outside Norway",
      reasoning: `Norway is outside the EU VAT area; goods supplied to ${context.buyerCountry} are exported (mval. § 6-21).`,
      scope: DOCUMENT_SCOPE,
    };
  }

  if (context.buyerCountry === "NO") {
    return {
      ruleId: "tax-semantics-no#1",
      categoryCode: "S",
      reasoning: "Domestic NO→NO supply, Norwegian MVA (mval. Kap. 5).",
      scope: DOCUMENT_SCOPE,
    };
  }

  throw new TaxRuleError(
    "NO_TAX_RULE",
    `No rule in docs/tax-semantics-no.md matches this TaxContext (seller ${context.sellerCountry}, buyer ` +
      `${context.buyerCountry}, buyerIsBusiness ${context.buyerIsBusiness}, supplyType ${context.supplyType}).`,
    "tax-semantics-no#unresolved",
  );
}

export function resolveNorwegianLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
): string {
  return resolveJurisdictionLineRate(
    {
      jurisdictionName: "Norway",
      rulePrefix: "tax-semantics-no",
      currentPeriod: NO_CURRENT_PERIOD,
      disallowedRates: [
        {
          rate: "11.11",
          reason: "raw fish rate (mval. § 5-8) is outside the supported standard/reduced/low tiers",
        },
      ],
    },
    decision,
    context,
    taxRateKind,
    chargedVatRate,
  );
}
