import type { XmlErrorCode } from "@normwerk/einvoice-xml";

/**
 * T-077: every code `@normwerk/einvoice-cii` raises (`EinvoiceError.code`). Stable across releases; the
 * published error reference is generated from the comments below.
 */
export type CiiErrorCode =
  | XmlErrorCode
  /** The invoice carries a field the CII serialization does not write yet (listed in the message). It is
   * refused rather than dropped from the XML without a trace. Leave the field out, or map it only once a
   * release writes it — see the mapping reference for the fields it writes. */
  | "UNMAPPED_INVOICE_FIELDS";
