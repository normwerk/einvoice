import { EinvoiceError } from "@normwerk/einvoice-model";
import type { DeliveryErrorCode } from "./error-codes.js";

export interface DeliveryErrorOptions {
  readonly retryable?: boolean | undefined;
  readonly httpStatus?: number | undefined;
}

/** Typed error raised by Peppol Access Point delivery providers. */
export class DeliveryError extends EinvoiceError<DeliveryErrorCode> {
  readonly retryable: boolean;
  readonly httpStatus?: number | undefined;

  constructor(code: DeliveryErrorCode, message: string, options: DeliveryErrorOptions = {}) {
    super(code, message);
    this.name = "DeliveryError";
    this.retryable = options.retryable ?? false;
    if (options.httpStatus !== undefined) {
      this.httpStatus = options.httpStatus;
    }
  }
}
