/**
 * `@normwerk/einvoice-cii` — CII D16B serializer (plan-v0.1 §4.2, T-020).
 *
 * `serializeCii()` is a pure function: `Invoice` in, XML text out, no I/O.
 * Element order and paths come from `generated/plan.ts`; the interpreter
 * that walks it lives in `@normwerk/einvoice-xml` (ADR-004).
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
import type { CiiErrorCode } from "./error-codes.js";
import { invoicePlan } from "./generated/plan.js";

export const CII_NAMESPACES: Readonly<Record<string, string>> = {
  rsm: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  ram: "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
  udt: "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
  qdt: "urn:un:unece:uncefact:data:standard:QualifiedDataType:100",
};

/**
 * Profiles this package can target. Only the base EN 16931 CII binding is
 * implemented so far — XRechnung's own customization-ID/BR-DE-* prechecks
 * (`profileViolations` below) are T-021, not yet written.
 */
export type CiiProfile = "en16931-cii" | "xrechnung-3.0-cii";

export interface SerializeOptions {
  readonly profile: CiiProfile;
  /** `false` (default) for byte-stable output; a number of spaces to pretty-print for human debugging only (ADR-004: never compared byte-for-byte). */
  readonly indent?: false | number;
}

export interface ProfileViolation {
  readonly rule: string;
  readonly message: string;
}

export interface SerializeResult {
  readonly xml: string;
  /** Profile-specific prechecks found before serialization (T-021 — always empty for now). */
  readonly profileViolations: readonly ProfileViolation[];
}

/**
 * P-43: an `Invoice` field the serialization plan has no place for. The model carries some business terms
 * this package does not write yet (BT-6/7/8, BT-111, BG-24, BG-26, BG-32); without this refusal they were
 * dropped from the XML without a trace.
 */
export class UnmappedInvoiceFieldsError extends EinvoiceError<CiiErrorCode> {
  constructor(readonly paths: readonly string[]) {
    super(
      "UNMAPPED_INVOICE_FIELDS",
      `serializeCii cannot write these Invoice fields to CII yet, and refuses rather than dropping them: ` +
        `${paths.join(", ")}. See docs/mapping-reference.md for the fields it writes.`,
    );
    this.name = "UnmappedInvoiceFieldsError";
  }
}

export function serializeWithPlan(
  root: PlanNode,
  data: unknown,
  options: SerializePlanOptions = { namespaces: CII_NAMESPACES },
): string {
  return serializeXmlWithPlan(root, data, options);
}

export function serializeCii(invoice: Invoice, options: SerializeOptions): SerializeResult {
  void options; // profile prechecks land in T-021; base CII binding is profile-agnostic so far.
  const unmapped = unmappedPaths(invoicePlan, invoice);
  if (unmapped.length > 0) {
    throw new UnmappedInvoiceFieldsError(unmapped);
  }
  return { xml: serializeWithPlan(invoicePlan, invoice), profileViolations: [] };
}

export { invoicePlan } from "./generated/plan.js";
export { planPaths, UnrepresentableCharacterError, unmappedPaths };
export type { PlanNode, QName, SerializePlanOptions };
export type { CiiErrorCode } from "./error-codes.js";
