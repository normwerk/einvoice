# @normwerk/einvoice-medusa

## 0.2.2

### Patch Changes

- Release v0.2.2:

  - Add Benelux seller support (`BE` Belgium and `NL` the Netherlands) under Peppol BIS Billing 3.0 in `@normwerk/einvoice-commerce`:
    - Belgian VAT rules (`Art. 37 WBTW` / `KB nr. 20`: `21%`, `12%`, `6%`, intra-EU `K`, export `G`, OSS, domestic/cross-border `AE`, `E`, `Z`), KBO/BCE (`0208`) Mod-97 enterprise number & VAT-ID validation, and `PEPPOL-COMMON-R043` scheme enforcement.
    - Dutch VAT rules (`Wet OB 1968`: `21%`, `9%`, refusing `"low"`), KvK (`0106`) / OIN (`0190`) validation (`NL-R-003`, `NL-R-005`), dual `omzetbelastingnummer` (11-proef) and `btw-id` (ISO 7064 Mod 97-10) VAT-ID validation, payment instruction & means enforcement (`NL-R-007`, `NL-R-008`), and Caribbean Netherlands / BES islands exclusion (`BQ` and `NL` postcodes `0000 AA – 0999 ZZ`).
  - Enable `BE` (`Europe/Brussels`) and `NL` (`Europe/Amsterdam`) sellers in `@normwerk/einvoice-medusa` and `@normwerk/einvoice-vendure`, and fix UBL `TaxInclusiveAmount` (`BT-112`) extraction in `@normwerk/einvoice-vendure` credit-note planning for prepaid invoices.
  - Add Benelux tax-semantics documentation (`docs/tax-semantics-be.md`, `docs/tax-semantics-nl.md`) and 16-document `phive` Peppol BIS Billing 3.0 conformance suite (`pnpm conformance:benelux`).

- Updated dependencies
  - @normwerk/einvoice-model@0.2.2
  - @normwerk/einvoice-cii@0.2.2
  - @normwerk/einvoice-ubl@0.2.2
  - @normwerk/einvoice-pdfa@0.2.2
  - @normwerk/einvoice-commerce@0.2.2
  - @normwerk/einvoice-delivery-peppol@0.2.2

## 0.2.1

### Patch Changes

- Release v0.2.1:

  - Add verified `BT-47-1` (`buyer.legalRegistrationIdentifierScheme`) and `BT-13` (`orderReference`) across `@normwerk/einvoice-model`, `@normwerk/einvoice-cii`, `@normwerk/einvoice-ubl` (including Peppol `PEPPOL-EN16931-R003` acceptance of `orderReference` without `buyerReference`), and `@normwerk/einvoice-commerce` (including automatic `"0184"` scheme defaulting for valid Danish buyer CVR numbers).
  - Enable Norwegian (`NO`), Danish (`DK`), and Swedish (`SE`) sellers in `@normwerk/einvoice-medusa`, wiring Peppol BIS Billing 3.0 UBL serialization, credit-note handling, preflight VAT checks, and seller registration/VAT-area options.
  - Add PII-free dry-run export (`exportVendureDryRun` and `einvoice-vendure-dry-run` CLI) to `@normwerk/einvoice-vendure`, verified against both SQL.js and PostgreSQL.
  - Add standalone TypeScript SDK quickstart documentation and verify browser-bundle compatibility for `@normwerk/einvoice-commerce` and `@normwerk/einvoice-model`.

- Updated dependencies
  - @normwerk/einvoice-model@0.2.1
  - @normwerk/einvoice-cii@0.2.1
  - @normwerk/einvoice-ubl@0.2.1
  - @normwerk/einvoice-pdfa@0.2.1
  - @normwerk/einvoice-commerce@0.2.1
  - @normwerk/einvoice-delivery-peppol@0.2.1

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
  - @normwerk/einvoice-cii@0.2.0
  - @normwerk/einvoice-ubl@0.2.0
  - @normwerk/einvoice-pdfa@0.2.0
  - @normwerk/einvoice-commerce@0.2.0
  - @normwerk/einvoice-delivery-peppol@0.2.0

## 0.1.1

### Patch Changes

- Extract the deterministic XML serialization plan engine into `@normwerk/einvoice-xml` (adding default-namespace support, optional `QName` prefixes, `date-iso` formatting, and rejection of unpaired UTF-16 surrogates), keep `@normwerk/einvoice-cii` backwards-compatible, split German VAT rules into `rules/de.ts`, and verify compatibility with Medusa 2.24.1.
- Updated dependencies
  - @normwerk/einvoice-cii@0.1.1
  - @normwerk/einvoice-commerce@0.1.1

## 0.1.0

### Minor Changes

- First release. A Medusa v2 plugin (Medusa 2.12–2.15, and 2.18 or a later 2.x release) for a seller in
  Germany: an invoice when an order is fulfilled — for what that shipment ships — and a credit note,
  referencing the invoice, when the order is refunded or cancelled. XRechnung 3.0 or ZUGFeRD / Factur-X,
  optionally as a PDF/A-3 hybrid from the bundled renderer or the shop's own PDF. Documents are stored
  privately and can be downloaded in Medusa Admin and, by the customer, through the Store API. A refused
  document shows its reason and code in the order's "E-Invoices" block and can be issued again; exchanges
  and warranty replacements are refused visibly, and a price edited after the invoice is noted. The plugin
  does not start for a seller outside Germany or on a Medusa release it has not been shown to work on.
  A dry run takes a period of past orders on a staging copy and reports, for every fulfillment, whether the
  plugin would issue the invoice, issue it with a notice, or refuse it and why — issuing nothing, in a report
  without personal data ([dry run](https://github.com/normwerk/einvoice/blob/main/docs/dry-run.md)).
  Semantic versioning covers its documented interface only — [Versioning](README.md#versioning); every
  other file in the package is internal.

### Patch Changes

- Updated dependencies
  - @normwerk/einvoice-model@0.1.0
  - @normwerk/einvoice-commerce@0.1.0
  - @normwerk/einvoice-cii@0.1.0
  - @normwerk/einvoice-pdfa@0.1.0
