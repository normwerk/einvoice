# Quickstart: Standalone TypeScript SDK

Back to [`docs/README.md`](README.md).

Use the `@normwerk/einvoice-*` core packages directly from any TypeScript or Node.js application without Medusa or Vendure: build EN 16931 invoices with verified tax rules, serialize XRechnung 3.0 CII XML, embed ZUGFeRD / Factur-X PDF/A-3b, and serialize Peppol BIS Billing 3.0 UBL 2.1 XML.

## 1. Install

```bash
npm install @normwerk/einvoice-commerce @normwerk/einvoice-model @normwerk/einvoice-xml @normwerk/einvoice-cii @normwerk/einvoice-ubl @normwerk/einvoice-pdfa
```

`@normwerk/einvoice-model`, `@normwerk/einvoice-commerce`, `@normwerk/einvoice-xml`, `@normwerk/einvoice-cii`, and `@normwerk/einvoice-ubl` contain no `node:*` runtime imports and bundle cleanly for browsers or edge runtimes. `@normwerk/einvoice-pdfa` uses `node:crypto` for deterministic PDF trailer IDs and runs on Node.js `>=22`.

## 2. Build an invoice and generate XRechnung CII + ZUGFeRD PDF/A-3b

```ts
import { writeFile } from "node:fs/promises";
import { buildInvoice } from "@normwerk/einvoice-commerce";
import { serializeCii } from "@normwerk/einvoice-cii";
import { embedInvoiceInPdfA3, renderInvoicePdf } from "@normwerk/einvoice-pdfa";

const { invoice, decisions, warnings } = buildInvoice({
  schemaVersion: 1,
  document: {
    kind: "invoice",
    number: "RE-2026-0001",
    issueDate: "2026-05-15",
    currency: "EUR",
  },
  seller: {
    name: "Example GmbH",
    countryCode: "DE",
    addressLine1: "Musterstraße 1",
    city: "Berlin",
    postCode: "10115",
    vatIdentifier: "DE123456789",
    electronicAddress: "billing@example.de",
    electronicAddressScheme: "EM",
    contact: {
      name: "Accounting",
      telephone: "+49 30 1234567",
      email: "billing@example.de",
    },
  },
  buyer: {
    name: "Kunde AG",
    countryCode: "DE",
    addressLine1: "Hauptstraße 10",
    city: "München",
    postCode: "80331",
    electronicAddress: "ap@kunde.de",
    electronicAddressScheme: "EM",
  },
  lines: [
    {
      identifier: "1",
      quantity: "2",
      unitCode: "C62",
      netPrice: "100.00",
      itemName: "Consulting services",
      taxRateKind: "standard",
      chargedVatRate: "19",
    },
  ],
  payment: {
    means: "58",
    iban: "DE89370400440532013000",
  },
  references: {
    buyerReference: "PO-2026-42",
  },
  taxContext: {
    sellerCountry: "DE",
    sellerVatId: "DE123456789",
    buyerCountry: "DE",
    buyerIsBusiness: true,
    ossRegistered: false,
    supplyType: "services",
  },
});

// 1. Serialize XRechnung 3.0 / EN 16931 CII XML
const { xml: ciiXml } = serializeCii(invoice, { profile: "xrechnung-3.0-cii" });
await writeFile("RE-2026-0001.xml", ciiXml, "utf8");

// 2. Render a PDF/A-eligible base PDF and embed the CII XML as PDF/A-3b
const basePdfBytes = await renderInvoicePdf(invoice);
const { pdfBytes, attachmentFilename } = await embedInvoiceInPdfA3(basePdfBytes, ciiXml, {
  profile: "EN16931",
  title: invoice.number,
});
await writeFile("RE-2026-0001.pdf", pdfBytes);

console.log({ decisions, warnings, attachmentFilename });
```

If you already generate your own PDF invoice layout, pass your PDF bytes instead of `renderInvoicePdf(invoice)`, and call `checkPdfAEligibility(yourPdfBytes)` from `@normwerk/einvoice-pdfa` beforehand to ensure fonts are embedded and the document is unencrypted.

## 3. Generate Peppol BIS Billing 3.0 (UBL 2.1)

For Nordic sellers (`NO`, `DK`, `SE`) or Peppol buyers, pass `serializeUbl` from `@normwerk/einvoice-ubl`. Peppol BIS Billing 3.0 accepts either `references.buyerReference` (`BT-10`) or `references.orderReference` (`BT-13`).

```ts
import { buildInvoice } from "@normwerk/einvoice-commerce";
import { serializeUbl } from "@normwerk/einvoice-ubl";

const { invoice } = buildInvoice({
  schemaVersion: 1,
  document: {
    kind: "invoice",
    number: "DK-2026-0001",
    issueDate: "2026-05-15",
    currency: "DKK",
  },
  seller: {
    name: "Nordic ApS",
    countryCode: "DK",
    addressLine1: "Bredgade 45",
    city: "København K",
    postCode: "1260",
    vatIdentifier: "DK10000009",
    legalRegistrationIdentifier: "10000009",
    electronicAddress: "10000009",
    electronicAddressScheme: "0184",
  },
  buyer: {
    name: "Køber A/S",
    countryCode: "DK",
    addressLine1: "Vestergade 12",
    city: "Aarhus C",
    postCode: "8000",
    legalRegistrationIdentifier: "20000007",
    electronicAddress: "20000007",
    electronicAddressScheme: "0184",
  },
  lines: [
    {
      identifier: "1",
      quantity: "1",
      unitCode: "C62",
      netPrice: "1000.00",
      itemName: "Annual subscription",
      taxRateKind: "standard",
      chargedVatRate: "25",
    },
  ],
  payment: {
    means: "30",
    iban: "DK5000400440116243",
  },
  references: {
    orderReference: "ORD-2026-88",
  },
  taxContext: {
    sellerCountry: "DK",
    sellerVatId: "DK10000009",
    buyerCountry: "DK",
    buyerIsBusiness: true,
    ossRegistered: false,
    supplyType: "services",
  },
});

const { xml: ublXml } = serializeUbl(invoice, { profile: "peppol-bis-3.0" });
```

For intra-EU supplies (category `K`), pass a `VatIdVerifier` result via `buildInvoice(input, { vatIdEvidence })` and include `delivery: { actualDeliveryDate, deliverToCountryCode }`. See [`docs/tax-semantics.md`](tax-semantics.md) for the complete tax decision table and [`docs/supported-countries.md`](supported-countries.md) for supported seller/buyer jurisdictions.
