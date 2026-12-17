import type {
  CommerceParty,
  EInvoiceProfileName,
  InvoiceNumberer,
  VatIdVerifier,
} from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { DeliveryProvider } from "@normwerk/einvoice-delivery-peppol" with {
  "resolution-mode": "import",
};
import type { Invoice, PaymentMeansCode } from "@normwerk/einvoice-model" with {
  "resolution-mode": "import",
};
import { PluginError } from "./errors.js";
import type { EinvoiceStorageStrategy } from "./storage.js";

export const EINVOICE_PLUGIN_OPTIONS = Symbol("EINVOICE_PLUGIN_OPTIONS");

export interface EinvoicePaymentConfig {
  readonly means: PaymentMeansCode;
  readonly iban?: string;
  readonly terms?: string;
}

export interface EinvoiceDeliveryOptions {
  readonly enabled: boolean;
  readonly provider?: DeliveryProvider;
}

export interface EinvoiceVendurePluginOptions {
  /** Seller party details used as `CommerceInvoiceInput.seller` on every issued document. */
  readonly seller: CommerceParty;
  /** Payment instruction (BG-16) carried on every document. */
  readonly payment: EinvoicePaymentConfig;
  /** Default profile passed to `selectProfile` (`"EN16931"`, `"XRECHNUNG"`, or `"PEPPOL_BIS"`). */
  readonly defaultProfile?: EInvoiceProfileName;
  /** Whether the seller is registered for EU OSS (`TaxContext.ossRegistered`). Defaults to `false`. */
  readonly ossRegistered?: boolean;
  /** Checks buyer VAT-IDs (e.g. VIES) before `buildInvoice` for intra-EU supplies. */
  readonly vatIdVerifier?: VatIdVerifier;
  /** Custom invoice/credit-note numberer; defaults to `SequentialNumberer` backed by `EinvoiceCounter`. */
  readonly numberer?: InvoiceNumberer;
  /** Custom private storage strategy; defaults to `LocalEinvoiceStorageStrategy` using `storageDir`. */
  readonly storageStrategy?: EinvoiceStorageStrategy;
  /** Private filesystem directory for `LocalEinvoiceStorageStrategy`. Defaults to `./einvoice-storage`. */
  readonly storageDir?: string;
  /** Fulfillment state that triggers automatic invoice issuance. Defaults to `"Shipped"`. */
  readonly issueOnFulfillmentState?: string;
  /** Optional base PDF renderer; when provided for CII profiles, XML is embedded as ZUGFeRD PDF/A-3. */
  readonly basePdf?: (invoice: Invoice) => Promise<Uint8Array | undefined> | Uint8Array | undefined;
  /** Optional Peppol Access Point delivery configuration (disabled by default). */
  readonly delivery?: EinvoiceDeliveryOptions;
  /** Deterministic clock override, intended for testing. */
  readonly now?: () => Date;
}

const SUPPORTED_SELLER_COUNTRIES = new Set(["DE", "NO", "DK", "SE", "BE", "NL"]);

function assertNonEmpty(value: unknown, label: string): void {
  if (typeof value !== "string" || value.trim() === "") {
    throw new PluginError(
      "INVALID_PLUGIN_OPTIONS",
      `EinvoiceVendurePlugin: missing required option "${label}".`,
    );
  }
}

export function assertValidOptions(options: EinvoiceVendurePluginOptions): void {
  if (options === null || typeof options !== "object" || options.seller === undefined) {
    throw new PluginError(
      "INVALID_PLUGIN_OPTIONS",
      'EinvoiceVendurePlugin: "seller" option is required.',
    );
  }
  const { seller, payment } = options;
  assertNonEmpty(seller.name, "seller.name");
  assertNonEmpty(seller.countryCode, "seller.countryCode");
  if (!SUPPORTED_SELLER_COUNTRIES.has(seller.countryCode)) {
    throw new PluginError(
      "UNSUPPORTED_SELLER_COUNTRY",
      `EinvoiceVendurePlugin: seller country "${seller.countryCode}" is not supported (supported: DE, NO, DK, SE, BE, NL).`,
    );
  }
  assertNonEmpty(seller.addressLine1, "seller.addressLine1");
  assertNonEmpty(seller.city, "seller.city");
  assertNonEmpty(seller.postCode, "seller.postCode");
  assertNonEmpty(seller.vatIdentifier, "seller.vatIdentifier");
  assertNonEmpty(seller.electronicAddress, "seller.electronicAddress");
  assertNonEmpty(seller.electronicAddressScheme, "seller.electronicAddressScheme");
  if (seller.contact === undefined) {
    throw new PluginError(
      "INVALID_PLUGIN_OPTIONS",
      'EinvoiceVendurePlugin: "seller.contact" (name, telephone, email) is required.',
    );
  }
  assertNonEmpty(seller.contact.name, "seller.contact.name");
  assertNonEmpty(seller.contact.telephone, "seller.contact.telephone");
  assertNonEmpty(seller.contact.email, "seller.contact.email");

  if (payment === undefined || typeof payment !== "object") {
    throw new PluginError(
      "INVALID_PLUGIN_OPTIONS",
      'EinvoiceVendurePlugin: "payment" option is required.',
    );
  }
  assertNonEmpty(payment.means, "payment.means");
  if (options.delivery?.enabled === true && options.delivery.provider === undefined) {
    throw new PluginError(
      "INVALID_PLUGIN_OPTIONS",
      'EinvoiceVendurePlugin: "delivery.provider" is required when "delivery.enabled" is true.',
    );
  }
  if (
    options.storageStrategy === undefined &&
    options.storageDir !== undefined &&
    options.storageDir.trim() === ""
  ) {
    throw new PluginError(
      "INVALID_PLUGIN_OPTIONS",
      'EinvoiceVendurePlugin: "storageDir" must be a non-empty path when provided.',
    );
  }
}
