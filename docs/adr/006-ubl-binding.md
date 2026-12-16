# ADR-006: OASIS UBL 2.1 binding and Peppol BIS Billing 3.0 validation

**Status:** Accepted — 2026-12-16

Back to [`docs/adr/README.md`](README.md) · [`docs/README.md`](../README.md).

## Context

`@normwerk/einvoice-cii` covers UN/CEFACT CII D16B for German XRechnung 3.0 and ZUGFeRD / Factur-X,
using the plan interpreter in `@normwerk/einvoice-xml` (ADR-004). Supporting Peppol BIS Billing 3.0
and XRechnung 3.0 UBL requires serializing the same `@normwerk/einvoice-model` `Invoice` model to
OASIS UBL 2.1 (`Invoice` and `CreditNote`) with its own XSD element sequences, root-supplied
`currencyID` attributes on every amount, and strict non-empty element rules (`PEPPOL-EN16931-R008`),
plus a dedicated Peppol validator alongside KoSIT, Mustang, and veraPDF (ADR-005).

## Decision

**Extend `@normwerk/einvoice-xml` without changing CII output.** `AttributeNode` gains `fromRoot`
(resolving against the root model object for `currencyCode` on nested amounts), `ElementNode` gains
`required`, and `SerializePlanOptions` gains `omitEmptyElements` (defaulting to `false` so CII
remains byte-identical, and set to `true` by `@normwerk/einvoice-ubl` to satisfy
`PEPPOL-EN16931-R008`).

**Two UBL 2.1 root plans (`Invoice` and `CreditNote`) sharing subtree builders.** When `typeCode === "381"`,
`serializeUbl()` selects `creditNotePlan` (`urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2`,
`cbc:CreditNoteTypeCode`, `cac:CreditNoteLine`, `cbc:CreditedQuantity`); all other document type codes
use `invoicePlan` (`urn:oasis:names:specification:ubl:schema:xsd:Invoice-2`, `cbc:InvoiceTypeCode`,
`cac:InvoiceLine`, `cbc:InvoicedQuantity`). Every element sequence is checked directly against the
vendored OASIS UBL 2.1 XSDs (`artifacts/ubl-2.1/schema/`) and ConnectingEurope `validation-1.3.16`
Schematron (`artifacts/ubl-2.1/schematron/`).

**Vendor only permissively licensed OASIS UBL 2.1 XSDs and ConnectingEurope EUPL-1.2 Schematron.**
OpenPeppol BIS `.sch` and codelist files are never vendored directly into this repository; Peppol BIS
Billing 3.0 validation is performed at test/conformance time by the pinned Helger `phive` Docker
image (`docker/phive/`, using `phive-rules-peppol` and `ph-ubl21`), which also powers L5 round-trip
parsing alongside `pnpm conformance:oracle-eu-ubl` (L4 against `@e-invoice-eu/core`).

**Profile requirements checked explicitly, model fields never mutated silently.** `serializeUbl()` reads
`specificationIdentifier`, `businessProcessType`, and `electronicAddress` / `electronicAddressScheme`
from the supplied `Invoice` rather than rewriting them, and refuses missing mandatory profile fields
(`buyerReference` under `peppol-bis-3.0` and `xrechnung-3.0-ubl`) with
`INVALID_UBL_PROFILE_REQUIREMENT`, and unmapped model fields with `UNMAPPED_UBL_FIELDS`.

## Consequences

- `einvoice-ubl` is a pure, zero-dependency format package over `einvoice-model` and `einvoice-xml`
  (MIT runtime closure preserved, enforced by `pnpm license-scan`).
- Both German XRechnung 3.0 UBL (KoSIT) and Peppol BIS Billing 3.0 (`phive`) run in CI and release
  conformance checks across all 14 fixtures (Invoice and CreditNote), alongside L4 (`@e-invoice-eu/core`)
  and L5 (`ph-ubl21` + independent arithmetic recomputation).

## Alternatives considered

- **Rewriting UBL strings directly without `@normwerk/einvoice-xml`** — rejected: duplicates XML 1.0
  character validation, escaping, and `unmappedPaths` checking across two format packages instead of
  keeping ADR-004's single plan engine.
- **Mutating `specificationIdentifier` or `electronicAddressScheme` inside `serializeUbl()`** — rejected:
  breaks the pure "model in, bytes out" contract and hides configuration mismatches that should be
  explicit at the caller or adapter boundary.
