/**
 * T-066/P-05/T-068: e-invoice profile selection by seller jurisdiction and recipient expectation.
 *
 * `EInvoiceProfileName` keeps the `"EN16931" | "XRECHNUNG"` ZUGFeRD names used by `@normwerk/einvoice-pdfa`
 * and adds `"PEPPOL_BIS"` for Peppol BIS Billing 3.0 (UBL, including Norwegian EHF 3.0).
 */
import { EinvoiceError, type CountryCode } from "@normwerk/einvoice-model";
import type { CommerceErrorCode } from "./error-codes.js";
import { buyerCountrySupport } from "./supported-jurisdictions.js";

export type EInvoiceProfileName = "EN16931" | "XRECHNUNG" | "PEPPOL_BIS";

export const EN16931_SPECIFICATION_IDENTIFIER = "urn:cen.eu:en16931:2017";
export const PEPPOL_BIS_SPECIFICATION_IDENTIFIER =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";

const PEPPOL_SELLER_COUNTRIES: ReadonlySet<CountryCode> = new Set(["NO", "DK", "SE", "BE", "NL"]);
const PEPPOL_BUYER_COUNTRIES: ReadonlySet<CountryCode> = new Set(["NO", "DK", "SE", "BE", "NL"]);

export type UnsupportedCountryReason = "not-yet-supported" | "clearance-model";

export class UnsupportedCountryError extends EinvoiceError<CommerceErrorCode> {
  constructor(
    readonly countryCode: CountryCode,
    readonly reason: UnsupportedCountryReason = "not-yet-supported",
  ) {
    super(
      reason === "clearance-model"
        ? "UNSUPPORTED_BUYER_COUNTRY_CLEARANCE"
        : "UNSUPPORTED_BUYER_COUNTRY",
      reason === "clearance-model"
        ? `Buyer country "${countryCode}" runs a mandatory clearance e-invoicing platform ` +
            `of its own (SDI/KSeF-style national XML) — no EN 16931 document, hybrid or pure XML, can be ` +
            `submitted through it. The document must be submitted through the national platform; that flow ` +
            `is out of scope for this package.`
        : `Buyer country "${countryCode}" is not yet supported — this release serves Germany, other ` +
            `EU/EEA member states, Switzerland, and the UK only.`,
    );
    this.name = "UnsupportedCountryError";
  }
}

export interface SelectProfileOptions {
  /** Seller country; omitted defaults to the legacy German-seller behavior. */
  readonly sellerCountry?: CountryCode | undefined;
  readonly buyerCountry: CountryCode;
  /** The buyer's declared Leitweg-ID (`CommerceInvoiceInput.references.leitwegId`): a German public-sector
   * buyer (B2G), for whom XRechnung's pure-XML delivery is mandatory. Ignored for a buyer outside Germany. */
  readonly leitwegId?: string | undefined;
  /** Caller's own preference when B2G-mandatory XRechnung does not override it. */
  readonly preferredProfile?: EInvoiceProfileName | undefined;
}

export function selectProfile(options: SelectProfileOptions): EInvoiceProfileName {
  const { sellerCountry, buyerCountry, leitwegId, preferredProfile } = options;

  switch (buyerCountrySupport(buyerCountry)) {
    case "clearance-unsupported":
      throw new UnsupportedCountryError(buyerCountry, "clearance-model");
    case "unsupported":
      throw new UnsupportedCountryError(buyerCountry);
    case "en16931":
      break;
  }

  if (sellerCountry !== undefined && PEPPOL_SELLER_COUNTRIES.has(sellerCountry)) {
    return preferredProfile ?? "PEPPOL_BIS";
  }

  if (buyerCountry === "DE" && leitwegId !== undefined) {
    return "XRECHNUNG";
  }

  if (preferredProfile !== undefined) {
    return preferredProfile;
  }

  if (PEPPOL_BUYER_COUNTRIES.has(buyerCountry)) {
    return "PEPPOL_BIS";
  }

  return "EN16931";
}
