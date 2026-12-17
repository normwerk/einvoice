/**
 * Jurisdiction dispatcher and shared primitives for the VAT-category rule tables (`DE`, `NO`, `DK`, `SE`, `BE`, `NL`).
 * `decideVatCategory` is synchronous and pure (ADR-001: VIES/registry checks happen before calling it).
 */
import type { CountryCode, IsoDate } from "@normwerk/einvoice-model";
import {
  BE_LOW_RATE,
  BE_REDUCED_RATE,
  BE_STANDARD_RATE,
  decideBelgianVatCategory,
  resolveBelgianLineRate,
} from "./rules/be.js";
import {
  DE_REDUCED_RATE,
  DE_STANDARD_RATE,
  decideGermanVatCategory,
  resolveGermanLineRate,
} from "./rules/de.js";
import { DK_STANDARD_RATE, decideDanishVatCategory, resolveDanishLineRate } from "./rules/dk.js";
import {
  NL_REDUCED_RATE,
  NL_STANDARD_RATE,
  decideDutchVatCategory,
  resolveDutchLineRate,
} from "./rules/nl.js";
import {
  NO_LOW_RATE,
  NO_REDUCED_RATE,
  NO_STANDARD_RATE,
  decideNorwegianVatCategory,
  resolveNorwegianLineRate,
} from "./rules/no.js";
import {
  SE_LOW_RATE,
  SE_REDUCED_RATE,
  SE_STANDARD_RATE,
  decideSwedishVatCategory,
  resolveSwedishLineRate,
} from "./rules/se.js";
import {
  MixedSupplyCrossBorderError,
  TaxRuleError,
  normalizeVatId,
  type TaxRateKind,
} from "./rules/shared.js";
import { EU_MEMBER_STATES, SUPPORTED_SELLER_COUNTRIES } from "./supported-jurisdictions.js";
import type { TaxContext, TaxDecision, VatIdEvidence } from "./types.js";

export {
  BE_LOW_RATE,
  BE_REDUCED_RATE,
  BE_STANDARD_RATE,
  DE_REDUCED_RATE,
  DE_STANDARD_RATE,
  DK_STANDARD_RATE,
  EU_MEMBER_STATES,
  MixedSupplyCrossBorderError,
  NL_REDUCED_RATE,
  NL_STANDARD_RATE,
  NO_LOW_RATE,
  NO_REDUCED_RATE,
  NO_STANDARD_RATE,
  SE_LOW_RATE,
  SE_REDUCED_RATE,
  SE_STANDARD_RATE,
  TaxRuleError,
  normalizeVatId,
};

function expectedVatArea(country: CountryCode): "EU" | "non-EU" {
  return EU_MEMBER_STATES.has(country) ? "EU" : "non-EU";
}

function assertSellerJurisdictionConsistent(context: TaxContext): void {
  const jurisdiction = context.sellerJurisdiction;
  if (jurisdiction === undefined) return;
  if (jurisdiction.country !== context.sellerCountry) {
    throw new TaxRuleError(
      "SELLER_JURISDICTION_MISMATCH",
      `taxContext.sellerJurisdiction.country "${jurisdiction.country}" does not match sellerCountry "${context.sellerCountry}".`,
      "tax-semantics#scope",
    );
  }
  const expected = expectedVatArea(context.sellerCountry);
  if (jurisdiction.vatArea !== expected) {
    throw new TaxRuleError(
      "SELLER_JURISDICTION_MISMATCH",
      `taxContext.sellerJurisdiction.vatArea "${jurisdiction.vatArea}" is invalid for sellerCountry "${context.sellerCountry}" (expected "${expected}").`,
      "tax-semantics#scope",
    );
  }
}

export function decideVatCategory(context: TaxContext, vatIdEvidence?: VatIdEvidence): TaxDecision {
  if (!SUPPORTED_SELLER_COUNTRIES.includes(context.sellerCountry)) {
    throw new TaxRuleError(
      "UNSUPPORTED_SELLER_COUNTRY",
      `decideVatCategory supports ${SUPPORTED_SELLER_COUNTRIES.join(", ")} sellers in this release — got sellerCountry "${context.sellerCountry}"`,
      "tax-semantics#scope",
    );
  }
  assertSellerJurisdictionConsistent(context);

  switch (context.sellerCountry) {
    case "DE":
      return decideGermanVatCategory(context, vatIdEvidence);
    case "NO":
      return decideNorwegianVatCategory(context);
    case "DK":
      return decideDanishVatCategory(context, vatIdEvidence);
    case "SE":
      return decideSwedishVatCategory(context, vatIdEvidence);
    case "BE":
      return decideBelgianVatCategory(context, vatIdEvidence);
    case "NL":
      return decideDutchVatCategory(context, vatIdEvidence);
    default:
      throw new TaxRuleError(
        "UNSUPPORTED_SELLER_COUNTRY",
        `decideVatCategory supports ${SUPPORTED_SELLER_COUNTRIES.join(", ")} sellers in this release — got sellerCountry "${context.sellerCountry}"`,
        "tax-semantics#scope",
      );
  }
}

export function resolveLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
  supplyDate?: IsoDate | undefined,
): string {
  switch (context.sellerCountry) {
    case "DE":
      return resolveGermanLineRate(decision, context, taxRateKind, chargedVatRate, supplyDate);
    case "NO":
      return resolveNorwegianLineRate(decision, context, taxRateKind, chargedVatRate);
    case "DK":
      return resolveDanishLineRate(decision, context, taxRateKind, chargedVatRate);
    case "SE":
      return resolveSwedishLineRate(decision, context, taxRateKind, chargedVatRate, supplyDate);
    case "BE":
      return resolveBelgianLineRate(decision, context, taxRateKind, chargedVatRate);
    case "NL":
      return resolveDutchLineRate(decision, context, taxRateKind, chargedVatRate);
    default:
      throw new TaxRuleError(
        "UNSUPPORTED_SELLER_COUNTRY",
        `resolveLineRate supports ${SUPPORTED_SELLER_COUNTRIES.join(", ")} sellers in this release — got sellerCountry "${context.sellerCountry}"`,
        "tax-semantics#scope",
      );
  }
}
