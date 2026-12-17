# @normwerk/einvoice-conformance

## 0.2.2

### Patch Changes

- Release v0.2.2:

  - Add Benelux seller support (`BE` Belgium and `NL` the Netherlands) under Peppol BIS Billing 3.0 in `@normwerk/einvoice-commerce`:
    - Belgian VAT rules (`Art. 37 WBTW` / `KB nr. 20`: `21%`, `12%`, `6%`, intra-EU `K`, export `G`, OSS, domestic/cross-border `AE`, `E`, `Z`), KBO/BCE (`0208`) Mod-97 enterprise number & VAT-ID validation, and `PEPPOL-COMMON-R043` scheme enforcement.
    - Dutch VAT rules (`Wet OB 1968`: `21%`, `9%`, refusing `"low"`), KvK (`0106`) / OIN (`0190`) validation (`NL-R-003`, `NL-R-005`), dual `omzetbelastingnummer` (11-proef) and `btw-id` (ISO 7064 Mod 97-10) VAT-ID validation, payment instruction & means enforcement (`NL-R-007`, `NL-R-008`), and Caribbean Netherlands / BES islands exclusion (`BQ` and `NL` postcodes `0000 AA – 0999 ZZ`).
  - Enable `BE` (`Europe/Brussels`) and `NL` (`Europe/Amsterdam`) sellers in `@normwerk/einvoice-medusa` and `@normwerk/einvoice-vendure`, and fix UBL `TaxInclusiveAmount` (`BT-112`) extraction in `@normwerk/einvoice-vendure` credit-note planning for prepaid invoices.
  - Add Benelux tax-semantics documentation (`docs/tax-semantics-be.md`, `docs/tax-semantics-nl.md`) and 16-document `phive` Peppol BIS Billing 3.0 conformance suite (`pnpm conformance:benelux`).

## 0.2.1

### Patch Changes

- Release v0.2.1:

  - Add verified `BT-47-1` (`buyer.legalRegistrationIdentifierScheme`) and `BT-13` (`orderReference`) across `@normwerk/einvoice-model`, `@normwerk/einvoice-cii`, `@normwerk/einvoice-ubl` (including Peppol `PEPPOL-EN16931-R003` acceptance of `orderReference` without `buyerReference`), and `@normwerk/einvoice-commerce` (including automatic `"0184"` scheme defaulting for valid Danish buyer CVR numbers).
  - Enable Norwegian (`NO`), Danish (`DK`), and Swedish (`SE`) sellers in `@normwerk/einvoice-medusa`, wiring Peppol BIS Billing 3.0 UBL serialization, credit-note handling, preflight VAT checks, and seller registration/VAT-area options.
  - Add PII-free dry-run export (`exportVendureDryRun` and `einvoice-vendure-dry-run` CLI) to `@normwerk/einvoice-vendure`, verified against both SQL.js and PostgreSQL.
  - Add standalone TypeScript SDK quickstart documentation and verify browser-bundle compatibility for `@normwerk/einvoice-commerce` and `@normwerk/einvoice-model`.

## 0.2.0

### Minor Changes

- Release v0.2.0:

  - Add OASIS UBL 2.1 serializer and profiles (Peppol BIS Billing 3.0 and XRechnung 3.0 UBL) in `@normwerk/einvoice-ubl`, with Helger `phive` L1+L2 validation, `ph-ubl21` L5 round-trip verification, and L4 UBL differential oracle checks in `@normwerk/einvoice-conformance`.
  - Add Nordic seller tax rules and Peppol BIS Billing 3.0 support for Norway (MVA), Denmark (moms), and Sweden (moms) in `@normwerk/einvoice-commerce`, plus seller legal registration fields (`BT-30`, `BT-33`, `BT-34`) in `@normwerk/einvoice-model`, `@normwerk/einvoice-cii`, and `@normwerk/einvoice-ubl`.
  - Add `@normwerk/einvoice-delivery-peppol` (Peppol Access Point delivery contract, Recommand.eu client, and webhook signature verification) and opt-in Peppol UBL delivery in `@normwerk/einvoice-medusa`.
  - Add `@normwerk/einvoice-vendure`, a Vendure v3 plugin supporting XRechnung 3.0, ZUGFeRD / Factur-X (CII + PDF/A-3b), Peppol BIS Billing 3.0 (UBL 2.1), opt-in Peppol Access Point delivery, Admin Dashboard extension, Admin/Shop GraphQL APIs, and dry-run simulation.

## 0.1.0

### Minor Changes

- First release. A command-line wrapper around the official validators, run in Docker:
  `pnpm conformance validate <file>` checks an XML document with the KoSIT Validator, or a PDF with veraPDF,
  and reports the verdict as JSON. Development tooling only: nothing shipped depends on it at runtime.
  `npx @normwerk/einvoice-conformance dry-run <folder>` is the second step of the Medusa plugin's dry run: it
  validates the invoices' XML with KoSIT and Mustang and writes the report as Markdown. The report's format —
  its JSON types and its Markdown — is exported from the package.
