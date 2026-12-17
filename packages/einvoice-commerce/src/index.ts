/**
 * `@normwerk/einvoice-commerce` — commerce order/refund → EN 16931 tax
 * semantics (plan-v0.1 §4.4, T-060/T-061/T-063/T-064/T-065, W9).
 * Platform-agnostic: no Medusa or Vendure type in this package
 * (`AGENTS.md` §6).
 */
export type {
  BuildResult,
  BuildWarning,
  CommerceCharge,
  CommerceShipping,
  CommerceInvoiceInput,
  CommerceInvoiceInputSchemaVersion,
  CommerceLine,
  CommerceLineAllowance,
  CommerceParty,
  RegimeOverride,
  TaxContext,
  TaxDecision,
  TaxDecisionScope,
  VatIdEvidence,
  VatIdVerifier,
} from "./types.js";

export {
  buildInvoice,
  DecisionCarriedToInvoiceError,
  InvoicedRateOnInvoiceError,
  InvalidAssembledInvoiceError,
  InvalidBuyerIdentifierError,
  InvalidCommerceInvoiceInputError,
  DuplicateBuyerReferenceError,
  InvalidLeitwegIdError,
  InvalidPaidAmountError,
  InvalidPriceBasisError,
  InvalidSellerIdentifierError,
  LineAllowanceExceedsLineAmountError,
  MissingBuyerIdentifierForReverseChargeError,
  MissingBuyerVatIdError,
  MissingBuyerVatIdForCrossBorderServiceError,
  MissingCorrectedInvoiceReferenceError,
  MissingDeliveryInfoForIntraCommunitySupplyError,
  MissingDocumentNumberError,
  MissingElectronicAddressError,
  MissingPaymentInstructionsError,
  MissingSellerAddressError,
  MissingSellerContactError,
  MissingSellerLegalRegistrationError,
  MissingSwedishFSkattError,
  UnsupportedPaymentMeansError,
  UnsupportedSchemaVersionError,
  type BuildInvoiceOptions,
} from "./build-invoice.js";

export { commerceInvoiceInputJsonSchema } from "./generated/json-schema.js";
export { apportionAmount } from "./decimal.js";
export {
  allocateCreditAcrossRates,
  CreditExceedsInvoiceError,
  type AmountAtRate,
  type CreditAllocationInput,
  type CreditPiece,
  type ReturnToCredit,
} from "./credit-allocation.js";
export {
  validateCommerceInvoiceInput,
  type CommerceInvoiceInputValidationResult,
} from "./validate.js";

export {
  computeLeitwegIdCheckDigits,
  validateLeitwegId,
  type LeitwegIdValidationResult,
} from "./leitweg-id.js";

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
  decideVatCategory,
  resolveLineRate,
} from "./tax-rules.js";

export { MapVatIdVerifier, StaticVatIdVerifier } from "./vat-id-verifier.js";
export {
  MapOrgRegistryVerifier,
  StaticOrgRegistryVerifier,
  type OrgRegistryEvidence,
  type OrgRegistryVerifier,
} from "./org-registry-verifier.js";
export {
  validateBeEnterpriseNumber,
  validateBeVatId,
  validateDkCvr,
  validateDkVatId,
  validateGln,
  validateNlKvk,
  validateNlOin,
  validateNlVatId,
  validateNoOrgNumber,
  validateNoVatId,
  validateSeOrgNumber,
  validateSeVatId,
} from "./identifiers.js";

export {
  DE_VAT_RATE_PERIODS,
  DE_VAT_RATES_FROM,
  germanVatRatesOn,
  type GermanVatRatePeriod,
  type NormQuote,
} from "./de-vat-rates.js";
export {
  SE_VAT_RATE_PERIODS,
  SE_VAT_RATES_FROM,
  swedishVatRatesOn,
  type SwedishNormQuote,
  type SwedishVatRatePeriod,
} from "./se-vat-rates.js";

export {
  BENELUX_SUPPORTED_SINCE,
  buyerCountrySupport,
  describeSupport,
  NORDICS_SUPPORTED_SINCE,
  specialVatTerritory,
  SUPPORTED_SELLER_COUNTRIES,
  SUPPORTED_SINCE,
  type BuyerCountrySupport,
  type SpecialVatTerritory,
} from "./supported-jurisdictions.js";

export type { CommerceErrorCode, TaxRuleCode } from "./error-codes.js";

export {
  InMemoryNumberingStore,
  SequentialNumberer,
  type InvoiceNumberer,
  type NumberingStore,
} from "./numbering.js";

export {
  EN16931_SPECIFICATION_IDENTIFIER,
  PEPPOL_BIS_SPECIFICATION_IDENTIFIER,
  selectProfile,
  UnsupportedCountryError,
  type EInvoiceProfileName,
  type SelectProfileOptions,
  type UnsupportedCountryReason,
} from "./profile.js";
