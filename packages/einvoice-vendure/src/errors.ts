/**
 * Stable error codes and error helpers for `@normwerk/einvoice-vendure`, mirroring
 * `@normwerk/einvoice-model`'s `EinvoiceError` (`code` + `docsUrl`).
 */
export const ERROR_REFERENCE_URL = "https://normwerk.dev/einvoice/docs/errors";

export type PluginErrorCode =
  | "INVALID_PLUGIN_OPTIONS"
  | "UNSUPPORTED_SELLER_COUNTRY"
  | "MISSING_BUYER_COUNTRY"
  | "MISSING_ORIGINAL_INVOICE"
  | "FULFILLMENT_MISSING"
  | "REFUND_MISSING"
  | "REFUND_NEEDS_MANUAL_CREDIT"
  | "INVALID_REGIME_OVERRIDE"
  | "INVALID_STORAGE_KEY"
  | "INTERNAL_ERROR";

export function errorDocsUrl(code: string): string {
  return `${ERROR_REFERENCE_URL}#${code.toLowerCase().replaceAll("_", "-")}`;
}

export class PluginError extends Error {
  readonly docsUrl: string;

  constructor(
    readonly code: PluginErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PluginError";
    this.docsUrl = errorDocsUrl(code);
  }
}

export function errorCodeOf(error: unknown): { readonly code: string; readonly docsUrl: string } {
  const { code, docsUrl } = (error ?? {}) as {
    readonly code?: unknown;
    readonly docsUrl?: unknown;
  };
  return typeof code === "string" && typeof docsUrl === "string"
    ? { code, docsUrl }
    : { code: "INTERNAL_ERROR", docsUrl: errorDocsUrl("INTERNAL_ERROR") };
}

export function errorForLog(error: unknown): string {
  const { code } = errorCodeOf(error);
  if (code !== "INTERNAL_ERROR") {
    return `${error instanceof Error ? error.message : String(error)} [${code}]`;
  }
  return `an unexpected ${error instanceof Error ? error.name : typeof error} [${code}]`;
}
