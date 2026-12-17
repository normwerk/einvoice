# @normwerk/einvoice-pdfa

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

## 0.1.0

### Minor Changes

- First release. `embedInvoiceInPdfA3` embeds the CII XML into a PDF as a PDF/A-3b ZUGFeRD / Factur-X
  hybrid — output intent, XMP metadata and the XML attachment. `checkPdfAEligibility` tells beforehand
  whether a PDF can become PDF/A: an encrypted PDF, or one using a font it does not embed, cannot, and is
  not repaired. `renderInvoicePdf` draws a plain A4 invoice or credit note, fonts embedded, for a shop with
  no PDF of its own. Checked by veraPDF and Mustang.

### Patch Changes

- Updated dependencies
  - @normwerk/einvoice-model@0.1.0
