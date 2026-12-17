/**
 * `@normwerk/einvoice-ubl` — OASIS UBL 2.1 serializer (`T-080`, `T-081`).
 *
 * `serializeUbl()` is a pure function: `Invoice` in, UBL 2.1 XML out, no I/O.
 * Element order and paths come from `generated/invoice-plan.ts` and
 * `generated/credit-note-plan.ts`; the interpreter lives in `@normwerk/einvoice-xml`
 * (ADR-004).
 */
import { EinvoiceError, type Invoice } from "@normwerk/einvoice-model";
import {
  planPaths,
  serializeWithPlan as serializeXmlWithPlan,
  UnrepresentableCharacterError,
  unmappedPaths,
  type PlanNode,
  type QName,
  type SerializePlanOptions,
} from "@normwerk/einvoice-xml";
import type { UblErrorCode } from "./error-codes.js";
import { creditNotePlan } from "./generated/credit-note-plan.js";
import { invoicePlan } from "./generated/invoice-plan.js";

export const UBL_INVOICE_NAMESPACES: Readonly<Record<string, string>> = {
  "": "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
};

export const UBL_CREDIT_NOTE_NAMESPACES: Readonly<Record<string, string>> = {
  "": "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
};

export type UblProfile = "peppol-bis-3.0" | "xrechnung-3.0-ubl" | "en16931-ubl";

export interface SerializeUblOptions {
  readonly profile: UblProfile;
}

export interface UblProfileViolation {
  readonly rule: string;
  readonly message: string;
}

export interface SerializeUblResult {
  readonly xml: string;
  readonly profileViolations: readonly UblProfileViolation[];
}

export class UnmappedUblFieldsError extends EinvoiceError<UblErrorCode> {
  constructor(readonly paths: readonly string[]) {
    super(
      "UNMAPPED_UBL_FIELDS",
      `serializeUbl cannot write these Invoice fields to UBL yet, and refuses rather than dropping them: ` +
        `${paths.join(", ")}.`,
    );
    this.name = "UnmappedUblFieldsError";
  }
}

export class InvalidUblProfileRequirementError extends EinvoiceError<UblErrorCode> {
  constructor(
    readonly rule: string,
    message: string,
  ) {
    super("INVALID_UBL_PROFILE_REQUIREMENT", `[${rule}] ${message}`);
    this.name = "InvalidUblProfileRequirementError";
  }
}

function validateProfileRequirements(invoice: Invoice, profile: UblProfile): void {
  if (
    profile === "peppol-bis-3.0" &&
    !invoice.buyerReference?.trim() &&
    !invoice.orderReference?.trim()
  ) {
    throw new InvalidUblProfileRequirementError(
      "PEPPOL-EN16931-R003",
      "Either buyerReference (BT-10) or orderReference (BT-13) is required for profile peppol-bis-3.0.",
    );
  }
  if (profile === "xrechnung-3.0-ubl" && !invoice.buyerReference?.trim()) {
    throw new InvalidUblProfileRequirementError(
      "BR-DE-15",
      "buyerReference (BT-10) is required for profile xrechnung-3.0-ubl.",
    );
  }
}

export function serializeUbl(invoice: Invoice, options: SerializeUblOptions): SerializeUblResult {
  const isCreditNote = invoice.typeCode === "381";
  const plan = isCreditNote ? creditNotePlan : invoicePlan;
  const namespaces = isCreditNote ? UBL_CREDIT_NOTE_NAMESPACES : UBL_INVOICE_NAMESPACES;

  const unmapped = unmappedPaths(plan, invoice);
  if (unmapped.length > 0) {
    throw new UnmappedUblFieldsError(unmapped);
  }

  validateProfileRequirements(invoice, options.profile);

  const xml = serializeXmlWithPlan(plan, invoice, {
    namespaces,
    omitEmptyElements: true,
  });

  return { xml, profileViolations: [] };
}

export { creditNotePlan, invoicePlan, planPaths, UnrepresentableCharacterError, unmappedPaths };
export type { PlanNode, QName, SerializePlanOptions };
export type { UblErrorCode } from "./error-codes.js";
