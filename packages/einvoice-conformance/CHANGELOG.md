# @normwerk/einvoice-conformance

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
