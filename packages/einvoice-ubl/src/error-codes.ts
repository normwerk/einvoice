import type { XmlErrorCode } from "@normwerk/einvoice-xml";

/**
 * Error codes `@normwerk/einvoice-ubl` raises (`EinvoiceError.code`). Stable across releases; the
 * published error reference is generated from the comments below.
 */
export type UblErrorCode =
  | XmlErrorCode
  /** The invoice carries a field the UBL serialization does not write yet (listed in the message). It is
   * refused rather than dropped from the XML without a trace. Leave the field out, or map it only once a
   * release writes it. */
  | "UNMAPPED_UBL_FIELDS"
  /** The invoice is missing a field required by the selected UBL profile (for example `buyerReference` under
   * Peppol BIS Billing 3.0 or XRechnung 3.0 UBL). Supply the required field or serialize with `en16931-ubl`. */
  | "INVALID_UBL_PROFILE_REQUIREMENT";
