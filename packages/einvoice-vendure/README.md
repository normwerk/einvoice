# `@normwerk/einvoice-vendure`

EN 16931 e-invoicing plugin for Vendure v3 (`@vendure/core@^3.8.3`, `@vendure/dashboard@^3.8.3`): issues
XRechnung 3.0, ZUGFeRD / Factur-X (CII + optional PDF/A-3b), and Peppol BIS Billing 3.0 (UBL 2.1) invoices for
sellers established in Germany, Norway, Denmark, Sweden, Belgium, and the Netherlands on fulfillment, and credit
notes (`381`) on settled refunds. All EN 16931 tax semantics and XML serialization live
in [`@normwerk/einvoice-commerce`](https://www.npmjs.com/package/@normwerk/einvoice-commerce) and its core
sibling packages; this adapter stays thin and platform-specific.

## Compatibility & Licensing

- **Target Vendure version:** `@vendure/core@^3.8.3`, `@vendure/common@^3.8.3`, and optional
  `@vendure/dashboard@^3.8.3`.
- **Node.js:** `>=22`.
- **Licensing:** `@normwerk/einvoice-vendure` is **MIT-licensed**. Vendure `3.x` (`@vendure/core`,
  `@vendure/common`, `@vendure/dashboard`) is dual-licensed by Vendure GmbH under `GPL-3.0-or-later` or the
  Vendure Commercial License (VCL), and is declared as a `peerDependency` supplied by your host Vendure
  application — never bundled or redistributed in this package.
- **Commercial support:** For commercial support, custom integrations, or version adaptations, contact
  `hello@normwerk.dev`.
- **Community:** See the pinned ["Who is using this?"](https://github.com/normwerk/einvoice/issues) issue in
  the repository.

## Features

- **Automatic issuance & credit notes:** Subscribes to `FulfillmentStateTransitionEvent` (default target
  state `'Shipped'`, configurable via `issueOnFulfillmentState`) and `RefundStateTransitionEvent` (`'Settled'`,
  using `Refund.total` and `Refund.lines`).
- **Private artifact storage:** Never stores invoices in Vendure's public `Asset` system. Ships
  `LocalEinvoiceStorageStrategy` (configurable private `storageDir`) and accepts any custom
  `EinvoiceStorageStrategy`.
- **Transactional sequential numbering:** `EinvoiceCounter` increments inside
  `TransactionalConnection.withTransaction` via `SequentialNumberer` (or inject a custom `numberer`).
- **Optional ZUGFeRD PDF/A-3b:** Pass `basePdf` (e.g. `renderInvoicePdf` from `@normwerk/einvoice-pdfa`) to
  embed CII XML inside a PDF/A-3b invoice.
- **Optional Peppol Access Point delivery:** Opt-in via `delivery: { enabled: true, provider }` using
  `@normwerk/einvoice-delivery-peppol` (disabled by default; persist-first with no email fallback).
- **Admin Dashboard extension & GraphQL/REST APIs:**
  - Order Detail side block & action bar download button (`@vendure/dashboard`)
  - Admin GraphQL: `einvoiceDocuments`, `einvoiceRefusals`, `retryEinvoiceFulfillment`, `retryEinvoiceRefund`,
    `runEinvoiceDryRun`
  - Shop GraphQL: `orderEinvoiceDocuments(orderCode: String!)` enforcing owner / `orderByCodeAccessStrategy`
    checks
  - Admin REST download: `GET /einvoice-admin/documents/:id/:artifact` (`xml` | `pdf`), enforcing
    `Permission.ReadOrder` and `ctx.session?.apiType === "admin"`.
- **Dry-run simulation & CLI export:** `EinvoiceDryRunService` plans invoices across orders without touching database rows,
  counters, storage, or events. The `einvoice-vendure-dry-run` CLI exports a PII-free `report.json` + `xml/` directory for
  [`@normwerk/einvoice-conformance`](https://www.npmjs.com/package/@normwerk/einvoice-conformance) (`npx @normwerk/einvoice-conformance dry-run <outDir>`).

## Install

```bash
npm install @normwerk/einvoice-vendure @normwerk/einvoice-model @normwerk/einvoice-commerce @normwerk/einvoice-cii @normwerk/einvoice-ubl @normwerk/einvoice-pdfa @normwerk/einvoice-delivery-peppol
```

## Quick configuration

```ts
import { EinvoiceVendurePlugin } from "@normwerk/einvoice-vendure";

export const config = {
  // ...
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
    }),
  ],
};
```

Generate and run your Vendure database migration so `EinvoiceDocument`, `EinvoiceCounter`, `EinvoiceRefusal`,
and the `Customer`/`Order` custom fields (`vatId`, `buyerReference`, `regimeOverride`, `ossRateOverride`) are
created:

```bash
npx vendure migrate
```

Full step-by-step setup: [`docs/quickstart-vendure.md`](https://github.com/normwerk/einvoice/blob/main/docs/quickstart-vendure.md).

## Semver boundaries

Semantic versioning covers this package's public interface only:

- `EinvoiceVendurePlugin.init(options)` and `EinvoiceVendurePluginOptions`
- TypeORM entities (`EinvoiceDocument`, `EinvoiceCounter`, `EinvoiceRefusal`) and registered `Customer`/`Order`
  custom fields
- Admin & Shop GraphQL extensions (`einvoiceDocuments`, `einvoiceRefusals`, `retryEinvoiceFulfillment`,
  `retryEinvoiceRefund`, `runEinvoiceDryRun`, `orderEinvoiceDocuments`)
- Admin REST download route (`/einvoice-admin/documents/:id/:artifact`)
- `EinvoiceStorageStrategy` interface and `EinvoiceService` / `EinvoiceDryRunService` public methods
- Exported event classes in `@normwerk/einvoice-vendure/events`

Internal mapping, XML parsing, and dashboard internal modules may change in minor/patch releases.

## License

MIT — see [`LICENSE`](LICENSE).
