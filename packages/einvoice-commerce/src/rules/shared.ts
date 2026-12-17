/**
 * Shared VAT-category, override, and rate-table helpers for all jurisdiction rule tables
 * (`rules/de.ts`, `rules/no.ts`, `rules/dk.ts`, `rules/se.ts`, `rules/be.ts`, `rules/nl.ts`).
 * Pure, synchronous functions (ADR-001).
 */
import { EinvoiceError, type CountryCode, type IsoDate } from "@normwerk/einvoice-model";
import { compareDecimals } from "../decimal.js";
import type { CommerceErrorCode, TaxRuleCode } from "../error-codes.js";
import { EU_MEMBER_STATES } from "../supported-jurisdictions.js";
import type { TaxContext, TaxDecision, TaxDecisionScope, VatIdEvidence } from "../types.js";

export type TaxRateKind = "standard" | "reduced" | "low";

export const DOCUMENT_SCOPE: TaxDecisionScope = { kind: "document" };

/** Compares VAT-IDs the way VIES does — ignoring case, spaces, dots and dashes. */
export function normalizeVatId(vatId: string): string {
  return vatId.replace(/[\s.-]/g, "").toUpperCase();
}

/** A refusal to decide the VAT, with the tax-semantics row it is about (`ruleId`) and why (`code`). */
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

/** A cross-border order with `supplyType: "mixed"` has no single correct EN 16931 category for the document. */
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

export interface EuJurisdictionRuleConfig {
  readonly sellerCountry: CountryCode;
  readonly docName: string;
  readonly rulePrefix: string;
  readonly domesticStatute: string;
  readonly intraEuExemptionText: string;
  readonly intraEuStatute: string;
  readonly exportExemptionText: string;
  readonly exportStatute: string;
  readonly domesticReverseChargeText: string;
  readonly domesticReverseChargeStatute: string;
  readonly crossBorderReverseChargeText: string;
  readonly crossBorderReverseChargeStatute: string;
  readonly exemptStatute: string;
  readonly ossStatute: string;
  readonly ossServiceFallbackStatute: string;
  /** When set (e.g. Sweden `SE-R-006` under Peppol BIS), OSS rates outside this list are refused. */
  readonly allowedOssRates?: readonly string[] | undefined;
}

export function ruleIdOf(prefix: string, row: number | string): string {
  return `${prefix}#${row}`;
}

export function decideDomesticOverrides(
  context: TaxContext,
  rulePrefix: string,
  exemptStatute: string,
  domesticReverseChargeStatute: string,
  domesticReverseChargeText: string,
  crossBorderHint: string,
): TaxDecision | undefined {
  const override = context.regimeOverride;
  if (override === undefined) return undefined;

  if (
    (override.kind === "zero-rated" || override.kind === "exempt") &&
    context.buyerCountry !== context.sellerCountry
  ) {
    const row = override.kind === "zero-rated" ? 8 : 6;
    throw new TaxRuleError(
      "OVERRIDE_OUT_OF_SCOPE",
      `${override.kind} override given for a buyer in ${context.buyerCountry} — row ${row} covers a ` +
        `domestic (${context.sellerCountry} → ${context.sellerCountry}) supply only. A cross-border order ` +
        `takes its category from the export, intra-EU, OSS or reverse-charge rows instead.`,
      ruleIdOf(rulePrefix, row),
    );
  }

  if (override.kind === "zero-rated") {
    return {
      ruleId: ruleIdOf(rulePrefix, 8),
      categoryCode: "Z",
      reasoning: `Explicit zero-rated override (regimeOverride.kind === 'zero-rated'). No BT-120/121 exemption text is attached: BR-Z-10 forbids one on a Z line.`,
      scope: DOCUMENT_SCOPE,
    };
  }

  if (override.kind === "exempt") {
    return {
      ruleId: ruleIdOf(rulePrefix, 6),
      categoryCode: "E",
      exemptionReasonText: override.reasonText,
      exemptionReasonCode: override.reasonCode,
      reasoning: `Explicit exempt override (${exemptStatute}): ${override.reasonText}`,
      scope: DOCUMENT_SCOPE,
    };
  }

  if (override.kind === "reverse-charge") {
    if (context.buyerCountry !== context.sellerCountry || !context.buyerIsBusiness) {
      throw new TaxRuleError(
        "OVERRIDE_OUT_OF_SCOPE",
        `reverse-charge override given for a non-domestic-B2B transaction — ${context.sellerCountry}→` +
          `${context.sellerCountry} B2B only; ${crossBorderHint}`,
        ruleIdOf(rulePrefix, 5),
      );
    }
    return {
      ruleId: ruleIdOf(rulePrefix, 5),
      categoryCode: "AE",
      exemptionReasonCode: "VATEX-EU-AE",
      exemptionReasonText: override.reasonText ?? domesticReverseChargeText,
      reasoning: `Domestic B2B reverse-charge supply (${domesticReverseChargeStatute}), explicit override.`,
      scope: DOCUMENT_SCOPE,
    };
  }

  return undefined;
}

export function decideEuVatCategory(
  config: EuJurisdictionRuleConfig,
  context: TaxContext,
  vatIdEvidence?: VatIdEvidence,
): TaxDecision {
  const { sellerCountry, rulePrefix, docName } = config;
  const override = context.regimeOverride;

  const domesticOverride = decideDomesticOverrides(
    context,
    rulePrefix,
    config.exemptStatute,
    config.domesticReverseChargeStatute,
    config.domesticReverseChargeText,
    `a cross-border reverse-charge service is row 12's own regimeOverride: { kind: "reverse-charge-cross-border" } instead — a different legal basis (${config.crossBorderReverseChargeStatute}, not ${config.domesticReverseChargeStatute}), not an extension of this override.`,
  );
  if (domesticOverride !== undefined) return domesticOverride;

  if (override?.kind === "reverse-charge-cross-border") {
    if (
      context.buyerCountry === sellerCountry ||
      !EU_MEMBER_STATES.has(context.buyerCountry) ||
      !context.buyerIsBusiness ||
      context.supplyType !== "services"
    ) {
      throw new TaxRuleError(
        "OVERRIDE_OUT_OF_SCOPE",
        `reverse-charge-cross-border override given outside its scope — ${docName} row 12 is ` +
          `${sellerCountry}→(other EU state) B2B service only. A domestic reverse-charge service is row 5's ` +
          `"reverse-charge" override instead; a non-EU B2B service is row 13, which has no override.`,
        ruleIdOf(rulePrefix, 12),
      );
    }
    return {
      ruleId: ruleIdOf(rulePrefix, 12),
      categoryCode: "AE",
      exemptionReasonCode: "VATEX-EU-AE",
      exemptionReasonText: override.reasonText ?? config.crossBorderReverseChargeText,
      reasoning:
        `Explicit cross-border reverse-charge override — intra-EU B2B service, place of supply in buyer ` +
        `country ${context.buyerCountry} (${config.crossBorderReverseChargeStatute}).`,
      scope: DOCUMENT_SCOPE,
    };
  }

  const buyerIsEu = EU_MEMBER_STATES.has(context.buyerCountry);
  const isCrossBorder = context.buyerCountry !== sellerCountry;

  if (isCrossBorder && context.supplyType === "mixed") {
    throw new MixedSupplyCrossBorderError(ruleIdOf(rulePrefix, "mixed-cross-border"));
  }

  if (
    buyerIsEu &&
    context.buyerCountry !== sellerCountry &&
    context.buyerIsBusiness &&
    context.supplyType === "services"
  ) {
    throw new TaxRuleError(
      "CROSS_BORDER_SERVICE_UNDECLARED",
      `${sellerCountry}→EU B2B service to ${context.buyerCountry} (${docName} row 12) has a settled category ` +
        `(AE) but no official artifact example confirms a real validator accepts it — refusing rather than ` +
        `guessing. If the supply is one, declare it: regimeOverride: { kind: "reverse-charge-cross-border" }.`,
      ruleIdOf(rulePrefix, 12),
    );
  }

  if (
    buyerIsEu &&
    context.buyerCountry !== sellerCountry &&
    context.buyerIsBusiness &&
    context.buyerVatId !== undefined &&
    context.supplyType !== "services"
  ) {
    const buyerVatId = normalizeVatId(context.buyerVatId);
    if (buyerVatId.startsWith(sellerCountry)) {
      throw new TaxRuleError(
        "BUYER_VAT_ID_DOMESTIC",
        `Intra-EU supply needs a buyer VAT-ID issued by another member state (${config.intraEuStatute}) ` +
          `— the buyer's VAT-ID is issued by ${sellerCountry}. Refusing category K.`,
        ruleIdOf(rulePrefix, 3),
      );
    }
    if (vatIdEvidence?.status === "valid") {
      if (normalizeVatId(vatIdEvidence.vatId) !== buyerVatId) {
        throw new TaxRuleError(
          "BUYER_VAT_ID_MISMATCH",
          `The positive VIES check is for another VAT-ID than the buyer's — refusing category K on ` +
            `evidence about a different number.`,
          ruleIdOf(rulePrefix, 3),
        );
      }
      return {
        ruleId: ruleIdOf(rulePrefix, 3),
        categoryCode: "K",
        exemptionReasonCode: "VATEX-EU-IC",
        exemptionReasonText: config.intraEuExemptionText,
        reasoning: `Buyer VAT-ID ${context.buyerVatId} confirmed valid by VIES (consultation ${vatIdEvidence.consultationNumber ?? "n/a"}, checked ${vatIdEvidence.checkedAt}).`,
        scope: DOCUMENT_SCOPE,
      };
    }
    if (override?.kind === "intra-eu-confirmed") {
      return {
        ruleId: ruleIdOf(rulePrefix, 3),
        categoryCode: "K",
        exemptionReasonCode: "VATEX-EU-IC",
        exemptionReasonText: config.intraEuExemptionText,
        reasoning: `VIES unavailable; manually confirmed — ${override.evidenceNote}`,
        scope: DOCUMENT_SCOPE,
      };
    }
    throw new TaxRuleError(
      "VAT_ID_UNVERIFIED",
      `Intra-EU supply needs a positive VIES check of the buyer's VAT-ID (vatIdEvidence.status === "valid") ` +
        `or an explicit regimeOverride: { kind: "intra-eu-confirmed" } — refusing to select category K on an ` +
        `unverified VAT-ID.`,
      ruleIdOf(rulePrefix, 3),
    );
  }

  if (!buyerIsEu && context.buyerIsBusiness && context.supplyType === "services") {
    throw new TaxRuleError(
      "NON_EU_SERVICE_UNSUPPORTED",
      `${sellerCountry}→non-EU B2B service to ${context.buyerCountry} (${docName} row 13) is CONTESTED — no ` +
        `artifact resolves whether this is AE, O, or G. Refusing rather than guessing.`,
      ruleIdOf(rulePrefix, 13),
    );
  }

  if (!buyerIsEu && context.supplyType !== "services") {
    return {
      ruleId: ruleIdOf(rulePrefix, 4),
      categoryCode: "G",
      exemptionReasonCode: "VATEX-EU-G",
      exemptionReasonText: config.exportExemptionText,
      reasoning: `Buyer country ${context.buyerCountry} is outside the EU (${config.exportStatute}).`,
      scope: DOCUMENT_SCOPE,
    };
  }

  if (
    buyerIsEu &&
    context.buyerCountry !== sellerCountry &&
    !context.buyerIsBusiness &&
    context.ossRegistered
  ) {
    if (context.ossRateOverride === undefined) {
      throw new TaxRuleError(
        "OSS_RATE_MISSING",
        `OSS distance sale to ${context.buyerCountry} needs taxContext.ossRateOverride — this package does ` +
          `not maintain a table of EU member states' VAT rates (${docName} row 7).`,
        ruleIdOf(rulePrefix, 7),
      );
    }
    if (
      !/^\d+(\.\d+)?$/.test(context.ossRateOverride) ||
      compareDecimals(context.ossRateOverride, "0") <= 0
    ) {
      throw new TaxRuleError(
        "OSS_RATE_INVALID",
        `taxContext.ossRateOverride "${context.ossRateOverride}" is not a VAT rate above zero — an OSS ` +
          `distance sale is taxed at the destination country's rate (${docName} row 7).`,
        ruleIdOf(rulePrefix, 7),
      );
    }
    if (
      config.allowedOssRates !== undefined &&
      !config.allowedOssRates.some(
        (allowed) => compareDecimals(context.ossRateOverride as string, allowed) === 0,
      )
    ) {
      throw new TaxRuleError(
        "OSS_RATE_INVALID",
        `taxContext.ossRateOverride "${context.ossRateOverride}" is rejected for ${sellerCountry} OSS under Peppol BIS ` +
          `(SE-R-006 requires a rate of ${config.allowedOssRates.join(", ")}%).`,
        ruleIdOf(rulePrefix, 7),
      );
    }
    if (context.supplyType !== "goods") {
      throw new TaxRuleError(
        "OSS_SERVICES_UNSUPPORTED",
        `OSS sale of services to a consumer in ${context.buyerCountry} — this package covers OSS distance ` +
          `sales of goods only (${config.ossServiceFallbackStatute}, ${docName} row 7).`,
        ruleIdOf(rulePrefix, 7),
      );
    }
    return {
      ruleId: ruleIdOf(rulePrefix, 7),
      categoryCode: "S",
      reasoning:
        `OSS one-stop-shop distance sale; rate is buyer country ${context.buyerCountry}'s own, supplied via ` +
        `ossRateOverride (${config.ossStatute}).`,
      scope: DOCUMENT_SCOPE,
    };
  }

  if (context.buyerCountry === sellerCountry) {
    return {
      ruleId: ruleIdOf(rulePrefix, 1),
      categoryCode: "S",
      reasoning: `Domestic ${sellerCountry}→${sellerCountry} supply, standard VAT regime (${config.domesticStatute}).`,
      scope: DOCUMENT_SCOPE,
    };
  }

  throw new TaxRuleError(
    "NO_TAX_RULE",
    `No rule in ${docName} matches this TaxContext (seller ${context.sellerCountry}, buyer ` +
      `${context.buyerCountry}, buyerIsBusiness ${context.buyerIsBusiness}, ossRegistered ${context.ossRegistered}) ` +
      `— refusing to guess a category.`,
    ruleIdOf(rulePrefix, "unresolved"),
  );
}

export interface RateTablePeriod {
  readonly from: IsoDate;
  readonly to?: IsoDate | undefined;
  readonly rates: Readonly<Partial<Record<TaxRateKind, string>>>;
}

export interface ResolveLineRateOptions {
  readonly jurisdictionName: string;
  readonly rulePrefix: string;
  readonly currentPeriod: RateTablePeriod;
  readonly periodOnDate?: ((date: IsoDate) => RateTablePeriod | undefined) | undefined;
  readonly allPeriods?: readonly RateTablePeriod[] | undefined;
  readonly ratesFrom?: IsoDate | undefined;
  readonly disallowedRates?:
    readonly { readonly rate: string; readonly reason: string }[] | undefined;
}

function kindForRate(period: RateTablePeriod, rate: string): TaxRateKind | undefined {
  for (const kind of ["standard", "reduced", "low"] as const) {
    const candidate = period.rates[kind];
    if (candidate !== undefined && compareDecimals(rate, candidate) === 0) {
      return kind;
    }
  }
  return undefined;
}

function periodLabel(period: RateTablePeriod): string {
  return period.to === undefined ? `since ${period.from}` : `from ${period.from} to ${period.to}`;
}

export function resolveJurisdictionLineRate(
  options: ResolveLineRateOptions,
  decision: TaxDecision,
  context: TaxContext,
  taxRateKind: TaxRateKind | undefined,
  chargedVatRate?: string | undefined,
  supplyDate?: IsoDate | undefined,
): string {
  if (decision.categoryCode !== "S") {
    return "0";
  }
  if (chargedVatRate !== undefined && !/^\d+(\.\d+)?$/.test(chargedVatRate)) {
    throw new TaxRuleError(
      "INVALID_CHARGED_RATE",
      `chargedVatRate "${chargedVatRate}" is not a VAT rate (a percentage such as "25").`,
      decision.ruleId,
    );
  }
  if (decision.ruleId === ruleIdOf(options.rulePrefix, 7)) {
    const ossRate = context.ossRateOverride;
    if (ossRate === undefined) {
      throw new TaxRuleError(
        "OSS_RATE_MISSING",
        "OSS rate missing — see decideVatCategory",
        decision.ruleId,
      );
    }
    if (taxRateKind === "reduced" || taxRateKind === "low") {
      throw new TaxRuleError(
        "OSS_REDUCED_RATE_UNSUPPORTED",
        `An OSS order with a ${taxRateKind}-rate line: taxContext.ossRateOverride declares one rate for the ` +
          `order, the destination country's standard rate, and a reduced destination rate cannot be declared yet. ` +
          `Refusing rather than invoicing the line at ${ossRate}%.`,
        decision.ruleId,
      );
    }
    if (chargedVatRate !== undefined && compareDecimals(chargedVatRate, ossRate) !== 0) {
      throw new TaxRuleError(
        "OSS_RATE_MISMATCH",
        `An OSS order line was charged ${chargedVatRate}% VAT, not the declared destination rate ` +
          `${ossRate}% (taxContext.ossRateOverride). Refusing rather than invoicing a rate the buyer was ` +
          `not charged; a reduced destination rate cannot be declared yet.`,
        decision.ruleId,
      );
    }
    return ossRate;
  }

  const domesticRuleId = ruleIdOf(options.rulePrefix, 1);
  const period =
    supplyDate !== undefined && options.periodOnDate !== undefined
      ? options.periodOnDate(supplyDate)
      : options.currentPeriod;
  if (period === undefined) {
    throw new TaxRuleError(
      "SUPPLY_DATE_BEFORE_RATE_TABLE",
      `The supply date ${supplyDate} is before ${options.ratesFrom}, the first day this package knows ` +
        `${options.jurisdictionName}'s VAT rates for — refusing rather than guessing a rate.`,
      domesticRuleId,
    );
  }

  if (taxRateKind !== undefined && period.rates[taxRateKind] === undefined) {
    const supported = Object.entries(period.rates)
      .map(([kind, rate]) => `${kind} (${rate}%)`)
      .join(", ");
    throw new TaxRuleError(
      "UNSUPPORTED_RATE_KIND",
      `${options.jurisdictionName} does not support taxRateKind "${taxRateKind}" — supported rates: ${supported}.`,
      domesticRuleId,
    );
  }

  if (chargedVatRate !== undefined && options.disallowedRates !== undefined) {
    const disallowed = options.disallowedRates.find(
      (entry) => compareDecimals(chargedVatRate, entry.rate) === 0,
    );
    if (disallowed !== undefined) {
      throw new TaxRuleError(
        "UNSUPPORTED_CHARGED_RATE",
        `A domestic line was charged ${chargedVatRate}% VAT (${disallowed.reason}) — refusing rather than guessing.`,
        domesticRuleId,
      );
    }
  }

  const availableRates = Object.values(period.rates)
    .filter((rate): rate is string => rate !== undefined)
    .map((rate) => `${rate}%`)
    .join(", ");

  const chargedKind =
    chargedVatRate === undefined ? undefined : kindForRate(period, chargedVatRate);
  if (chargedVatRate !== undefined && chargedKind === undefined) {
    if (options.allPeriods !== undefined && supplyDate !== undefined) {
      const chargedIn = options.allPeriods.find(
        (other) => kindForRate(other, chargedVatRate) !== undefined,
      );
      if (chargedIn !== undefined) {
        throw new TaxRuleError(
          "RATE_NOT_IN_FORCE_ON_SUPPLY_DATE",
          `A domestic line was charged ${chargedVatRate}% VAT, ${options.jurisdictionName}'s ` +
            `${kindForRate(chargedIn, chargedVatRate)} rate ${periodLabel(chargedIn)}, but it was supplied ` +
            `on ${supplyDate}, when the rates are ${availableRates}. The rate changed ` +
            `between the order and its delivery: refusing rather than invoicing either rate.`,
          domesticRuleId,
        );
      }
    }
    throw new TaxRuleError(
      "UNSUPPORTED_CHARGED_RATE",
      `A domestic line was charged ${chargedVatRate}% VAT, which is none of ${options.jurisdictionName}'s rates ` +
        `(${availableRates}). Refusing rather than invoicing a rate the buyer was not charged — check the shop's tax settings.`,
      domesticRuleId,
    );
  }

  if (taxRateKind !== undefined && chargedKind !== undefined && taxRateKind !== chargedKind) {
    throw new TaxRuleError(
      "CHARGED_RATE_MISMATCH",
      `A domestic line is classified as ${taxRateKind} rate but was charged ${chargedVatRate}% VAT — ` +
        `refusing to pick one of the two.`,
      domesticRuleId,
    );
  }

  const kind = taxRateKind ?? chargedKind;
  if (kind === undefined) {
    const kinds = Object.keys(period.rates)
      .map((k) => `'${k}'`)
      .join(" | ");
    throw new TaxRuleError(
      "LINE_RATE_UNKNOWN",
      `A domestic line needs taxRateKind (${kinds}) or the rate the shop charged (chargedVatRate) to resolve its rate — ` +
        `refusing to default silently.`,
      domesticRuleId,
    );
  }

  return period.rates[kind] as string;
}
