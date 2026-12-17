# Quickstart: `einvoice-vendure`

Back to [`docs/README.md`](README.md).

This guide walks through installing and configuring `@normwerk/einvoice-vendure` in a Vendure v3 project
(`@vendure/core@^3.8.3`, `@vendure/dashboard@^3.8.3`).

## Prerequisites

- Node.js `>=22`
- Vendure `^3.8.3` (`@vendure/core`, `@vendure/common`, and optionally `@vendure/dashboard`)
- Configured tax zones and tax rates in Vendure (orders without VAT on a domestic German sale are refused as
  `NO_VAT_CHARGED`)

## 1. Install

```bash
npm install @normwerk/einvoice-vendure @normwerk/einvoice-model @normwerk/einvoice-commerce @normwerk/einvoice-cii @normwerk/einvoice-ubl @normwerk/einvoice-pdfa @normwerk/einvoice-delivery-peppol
```

Note on licensing: `@normwerk/einvoice-vendure` is MIT-licensed. Vendure `3.x` itself is dual-licensed under
`GPL-3.0-or-later` / Vendure Commercial License (VCL) and is provided by your host application as a peer
dependency.

## 2. Configure the plugin

Register `EinvoiceVendurePlugin.init(...)` in `vendure-config.ts`:

```ts
import { EinvoiceVendurePlugin } from "@normwerk/einvoice-vendure";
import { renderInvoicePdf } from "@normwerk/einvoice-pdfa";

export const config = {
  // ...existing VendureConfig...
  plugins: [
    EinvoiceVendurePlugin.init({
      seller: {
        name: "Your Company GmbH",
        countryCode: "DE",
        addressLine1: "Musterstraße 1",
        city: "Berlin",
        postCode: "10115",
        vatIdentifier: "DE123456789",
        electronicAddress: "billing@yourcompany.example",
        electronicAddressScheme: "EM",
        contact: {
          name: "Accounting",
          telephone: "+49 30 1234567",
          email: "billing@yourcompany.example",
        },
      },
      payment: {
        means: "58",
        iban: "DE89370400440532013000",
      },
      storageDir: "./einvoice-storage",
      basePdf: async (invoice) => renderInvoicePdf(invoice),
    }),
  ],
};
```

Make sure `./einvoice-storage` is outside any public HTTP static root and excluded from `@vendure/asset-server-plugin`.

## 3. Generate and run migrations

Generate a Vendure migration (or synchronize in development) and apply it with:

```bash
npx vendure migrate
```

This adds:

- Tables: `einvoice_document`, `einvoice_counter`, `einvoice_refusal`
- Custom fields on `Customer`: `vatId`
- Custom fields on `Order`: `vatId`, `buyerReference`, `regimeOverride` (admin-only), `ossRateOverride`
  (admin-only)

## 4. Issue invoices and credit notes

1. Ensure your Vendure Channel has valid tax zones and tax rates (for example, `19%` / `7%` for Germany).
2. Place an order, capture/settle payment, create a fulfillment, and transition the fulfillment to
   `'Shipped'` (configurable via `issueOnFulfillmentState`).
3. The plugin generates the EN 16931 XML (and ZUGFeRD PDF/A-3b if `basePdf` is configured) and stores it
   privately via `EinvoiceStorageStrategy`.
4. Open the Order Detail view in `@vendure/dashboard` to view issued documents, download XML/PDF via the side
   panel or action bar, or retry any recorded refusal.
5. When a refund transitions to `'Settled'`, a Credit Note (`381`) is automatically generated from
   `Refund.total` and `Refund.lines`.

## 5. Dry run before enabling in production

Run the non-mutating dry-run mutation from the Admin GraphQL API (`Permission.ReadOrder`) to inspect how
historical orders would be assessed without writing any database rows, counters, or files:

```graphql
mutation {
  runEinvoiceDryRun(fromDate: "2026-01-01T00:00:00Z", toDate: "2026-12-31T23:59:59Z") {
    schemaVersion
    orders
    fulfillments
    wouldIssue
    wouldIssueWithNotice
    wouldRefuse
    alreadyInvoiced
    reportJson
  }
}
```

Or run the CLI exporter against your Vendure worker configuration to write a PII-free `report.json` and planned `xml/` artifacts for Docker validation (`pnpm conformance dry-run <outDir>`):

```bash
npx einvoice-vendure-dry-run --config ./vendure-config.js --out ./einvoice-dry-run
npx @normwerk/einvoice-conformance dry-run ./einvoice-dry-run
```
