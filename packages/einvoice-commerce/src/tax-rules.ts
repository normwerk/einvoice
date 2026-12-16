/**
 * T-061/W9: jurisdiction dispatcher and shared primitives for the VAT-category
 * rule tables (`docs/tax-semantics.md`, plan-v0.1 §3.5). `decideVatCategory` is
 * deliberately a plain, synchronous, pure function (ADR-001: no I/O in this
 * layer) — VIES verification (async, I/O) happens before calling it, and its
 * result is passed in as `vatIdEvidence`.
 *
 * Scope: Germany only (`STRATEGY.md` §2, v0.1). `sellerCountry` other than
 * `"DE"` is refused outright rather than silently reusing Germany's rates
 * or regime logic for a jurisdiction this table was never reviewed against.
 */
import { EinvoiceError, type IsoDate } from "@normwerk/einvoice-model";
import type { CommerceErrorCode, TaxRuleCode } from "./error-codes.js";
import {
  DE_REDUCED_RATE,
  DE_STANDARD_RATE,
  decideGermanVatCategory,
  resolveGermanLineRate,
} from "./rules/de.js";
import { EU_MEMBER_STATES, SUPPORTED_SELLER_COUNTRIES } from "./supported-jurisdictions.js";
import type { TaxContext, TaxDecision, VatIdEvidence } from "./types.js";

export { DE_REDUCED_RATE, DE_STANDARD_RATE, EU_MEMBER_STATES };

/** Compares VAT-IDs the way VIES does — ignoring case, spaces, dots and dashes — so a formatting difference
 * is never mistaken for a different number, and a different number is never mistaken for the same one. */
export function normalizeVatId(vatId: string): string {
  return vatId.replace(/[\s.-]/g, "").toUpperCase();
}

/** A refusal to decide the VAT, with the `docs/tax-semantics.md` row it is about (`ruleId`) and why (`code`). */
export class TaxRuleError extends EinvoiceError<TaxRuleCode> {
  constructor(
    code: TaxRuleCode,
    message: string,
    readonly ruleId: string,
  ) {
    super(code, message);
    this.name = "TaxRuleError";
  }
}

/** T-069/D-50 point 3: a cross-border order with `supplyType: "mixed"` has no single correct category for
 * the whole document — its own distinct class (not generic `TaxRuleError`) so a caller can catch this
 * specific, expected-and-actionable refusal instead of pattern-matching message text, which would break
 * the moment the message wording changes. */
export class MixedSupplyCrossBorderError extends EinvoiceError<CommerceErrorCode> {
  constructor(readonly ruleId: string) {
    super(
      "MIXED_SUPPLY_CROSS_BORDER",
      'A cross-border order with supplyType "mixed" (goods and services on one document) has no single ' +
        "correct EN 16931 category — decideVatCategory resolves exactly one category per document " +
        "(docs/tax-semantics.md's own rule; row 9's mixed rates are still one category, S, just two rates). " +
        'Two real outs: issue two separate invoices, one per supply type; or tag the line "goods" if the ' +
        "service is genuinely ancillary to it (a single Werklieferung, §3 Abs. 7 UStG — a question of fact " +
        "for you and your tax advisor). Splitting the order into separate fulfillments does not split the " +
        "invoice.",
    );
    this.name = "MixedSupplyCrossBorderError";
  }
}

/**
 * Resolves the VAT category/exemption for the whole commercial transaction
 * (`docs/tax-semantics.md` rows 1–8; row 9 — mixed rates — is not a
 * separate regime, it's two lines both resolving to category S with
 * different rates, handled per-line by `resolveLineRate`; row 10 — credit
 * note — reuses whatever regime applied to the corrected transaction and
 * is handled by `buildInvoice`, not here).
 *
 * Throws `TaxRuleError` rather than guessing whenever the facts given
 * don't unambiguously resolve to exactly one row — an unresolved K/AE/E/Z
 * case must not silently fall through to a domestic-standard-rate guess.
 */
export function decideVatCategory(context: TaxContext, vatIdEvidence?: VatIdEvidence): TaxDecision {
  if (!SUPPORTED_SELLER_COUNTRIES.includes(context.sellerCountry)) {
    throw new TaxRuleError(
      "UNSUPPORTED_SELLER_COUNTRY",
      `decideVatCategory only covers a German seller in this release — got sellerCountry "${context.sellerCountry}"`,
      "tax-semantics#scope",
    );
  }
  return decideGermanVatCategory(context, vatIdEvidence);
}

/**
 * Resolves the per-line rate for a category-S decision (domestic standard/
 * reduced, docs/tax-semantics.md rows 1/2/9, or OSS row 7). Categories that
 * are uniform for the whole transaction (K/G/AE/E/Z) never call this — their
 * rate is always "0", fixed in `decideVatCategory`'s own `TaxDecision`.
 *
 * `chargedVatRate` is the rate the shop charged on the line (`CommerceLine.chargedVatRate`). A line is never
 * invoiced at a rate other than the one it was charged at: a domestic line charged at anything but 19% or 7%,
 * or classified as one and charged the other, is refused (P-50); so is an OSS line charged at anything but
 * the declared destination rate, or classified as reduced (P-46) — the one declared rate is the destination's
 * standard rate, and a reduced destination rate cannot be declared yet.
 *
 * T-199: Germany's rates are those in force on `supplyDate` (`germanVatRatesOn`) — 16 % and 5 % for a supply
 * made between 2020-07-01 and 2020-12-31. Without a date, the rates in force as this release knows them. A
 * line charged at a German rate of another period — charged before the rate changed, delivered after — is
 * refused with its own code rather than invoiced at either rate.
 */
export function resolveLineRate(
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: "standard" | "reduced" | undefined,
  chargedVatRate?: string | undefined,
  supplyDate?: IsoDate | undefined,
): string {
  return resolveGermanLineRate(decision, context, taxRateKind, chargedVatRate, supplyDate);
}
