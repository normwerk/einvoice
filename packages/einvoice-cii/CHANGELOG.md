# @normwerk/einvoice-cii

## 0.2.0

### Minor Changes

- Release v0.2.0:

  - Add OASIS UBL 2.1 serializer and profiles (Peppol BIS Billing 3.0 and XRechnung 3.0 UBL) in `@normwerk/einvoice-ubl`, with Helger `phive` L1+L2 validation, `ph-ubl21` L5 round-trip verification, and L4 UBL differential oracle checks in `@normwerk/einvoice-conformance`.
  - Add Nordic seller tax rules and Peppol BIS Billing 3.0 support for Norway (MVA), Denmark (moms), and Sweden (moms) in `@normwerk/einvoice-commerce`, plus seller legal registration fields (`BT-30`, `BT-33`, `BT-34`) in `@normwerk/einvoice-model`, `@normwerk/einvoice-cii`, and `@normwerk/einvoice-ubl`.
  - Add `@normwerk/einvoice-delivery-peppol` (Peppol Access Point delivery contract, Recommand.eu client, and webhook signature verification) and opt-in Peppol UBL delivery in `@normwerk/einvoice-medusa`.
  - Add `@normwerk/einvoice-vendure`, a Vendure v3 plugin supporting XRechnung 3.0, ZUGFeRD / Factur-X (CII + PDF/A-3b), Peppol BIS Billing 3.0 (UBL 2.1), opt-in Peppol Access Point delivery, Admin Dashboard extension, Admin/Shop GraphQL APIs, and dry-run simulation.

### Patch Changes

- Updated dependencies
  - @normwerk/einvoice-model@0.2.0
  - @normwerk/einvoice-xml@0.2.0

## 0.1.1

### Patch Changes

- Extract the deterministic XML serialization plan engine into `@normwerk/einvoice-xml` (adding default-namespace support, optional `QName` prefixes, `date-iso` formatting, and rejection of unpaired UTF-16 surrogates), keep `@normwerk/einvoice-cii` backwards-compatible, split German VAT rules into `rules/de.ts`, and verify compatibility with Medusa 2.24.1.
- Updated dependencies
  - @normwerk/einvoice-xml@0.1.1

## 0.1.0

### Minor Changes

- First release. `serializeCii` writes an `Invoice` as UN/CEFACT CII D16B XML in two profiles — EN 16931
  (the XML of ZUGFeRD / Factur-X) and XRechnung 3.0 — byte-identical for the same input, in an element
  order checked against the official XSD. A field the profile cannot carry is refused
  (`UnmappedInvoiceFieldsError`), never dropped. Every fixture passes the KoSIT Validator and is compared
  with two independent generators.

### Patch Changes

- Updated dependencies
  - @normwerk/einvoice-model@0.1.0
