/**
 * Error codes `@normwerk/einvoice-delivery-peppol` raises (`DeliveryError.code`). Stable across releases;
 * the published error reference is generated from the comments below.
 */
export type DeliveryErrorCode =
  /** The recipient Peppol participant identifier was not found in the Peppol SMP directory. */
  | "PEPPOL_PARTICIPANT_NOT_FOUND"
  /** The recipient is registered on Peppol, but its SMP entry does not support this document type. */
  | "PEPPOL_DOCUMENT_TYPE_UNSUPPORTED"
  /** The Access Point rejected the UBL document during schema, Schematron, or business-rule validation. */
  | "PEPPOL_VALIDATION_REJECTED"
  /** Authentication or authorization with the Peppol Access Point failed (HTTP 401 or 403). */
  | "PEPPOL_AUTH_FAILED"
  /** The Peppol Access Point rejected the request due to rate limiting (HTTP 429). */
  | "PEPPOL_RATE_LIMITED"
  /** The Peppol Access Point is temporarily unavailable (HTTP 5xx or network failure). */
  | "PEPPOL_PROVIDER_UNAVAILABLE"
  /** The HTTP request to the Peppol Access Point timed out before a response was received. */
  | "PEPPOL_TIMEOUT"
  /** The Peppol Access Point returned a malformed, non-JSON, or incomplete response body. */
  | "PEPPOL_RESPONSE_INVALID"
  /** A webhook request's HMAC-SHA256 signature was missing, malformed, or did not match the payload. */
  | "PEPPOL_WEBHOOK_SIGNATURE_INVALID";
