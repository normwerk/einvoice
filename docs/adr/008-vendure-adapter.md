# ADR-008: Vendure v3 adapter (`@normwerk/einvoice-vendure`)

**Status:** Accepted — 2026-12-17

Back to [`docs/adr/README.md`](README.md) · [`docs/README.md`](../README.md).

## Context

`@normwerk/einvoice-model`, `@normwerk/einvoice-xml`, `@normwerk/einvoice-cii`, `@normwerk/einvoice-ubl`,
`@normwerk/einvoice-pdfa`, `@normwerk/einvoice-commerce`, and `@normwerk/einvoice-delivery-peppol` form a
platform-agnostic core (ADR-001, ADR-003, ADR-006, ADR-007). Supporting Vendure v3 (`@vendure/core@^3.8.3`
and `@vendure/dashboard@^3.8.3`) requires integrating with NestJS dependency injection, TypeORM entities,
Vendure's `EventBus`, GraphQL Admin/Shop APIs, REST downloads, and the React-based Admin Dashboard without
leaking any Vendure types into the core layers or violating Vendure's security and bundling constraints.

## Decision

**1. Thin CommonJS adapter package with isolated ESM Dashboard build.**

- `@normwerk/einvoice-vendure` is published as a CommonJS package (`main: ./dist/index.js`) with classic
  TypeScript decorator metadata (`experimentalDecorators: true`, `emitDecoratorMetadata: true`,
  `useDefineForClassFields: false` so `VendureEntity` constructor field hydration is preserved).
- `@vendure/dashboard` discovers plugin dashboard extensions by parsing compiled `.js` files with `acorn`
  for `__decorate([VendurePlugin({ ..., dashboard: "./dashboard/index.js" })], EinvoiceVendurePlugin)`.
  `src/plugin.ts` compiles to CommonJS (`dist/plugin.js`) matching that AST shape, while
  `src/dashboard/index.tsx` compiles via `tsconfig.dashboard.json` to ESM `dist/dashboard/index.js` for
  Vite bundling.
- All ESM-only `@normwerk/*` core packages (`@normwerk/einvoice-commerce`, `@normwerk/einvoice-cii`,
  `@normwerk/einvoice-ubl`, `@normwerk/einvoice-pdfa`) are imported dynamically with `await import(...)` at
  runtime, with `import type ... with { "resolution-mode": "import" }` for compile-time types.

**2. Licensing boundary.**

- `@normwerk/einvoice-vendure` itself is **MIT-licensed** and keeps all runtime dependencies strictly within
  the workspace's permissive MIT closure.
- Vendure `3.x` (`@vendure/core`, `@vendure/common`, `@vendure/dashboard`, `@vendure/testing`,
  `@vendure-io/ui`, `@vendure-io/design-tokens`) is dual-licensed under `GPL-3.0-or-later` and the Vendure
  Commercial License (VCL). Those packages sit strictly in `peerDependencies` and `devDependencies` (never in
  runtime `dependencies` and never redistributed in published tarballs) and are supplied by the host Vendure
  application.

**3. Private artifact storage (no `@vendure/asset-server-plugin`).**

- Vendure's `AssetServerPlugin` serves `Asset` keys without authentication by default. Invoice XML and
  PDF/A-3 files contain buyer PII and must never be stored as public `Asset` rows.
- Define `EinvoiceStorageStrategy` (`writeFile`, `readFile`, `deleteFile`, `exists`) with a default
  `LocalEinvoiceStorageStrategy` that stores artifacts in a private configurable directory (`storageDir`)
  with path-traversal validation (`INVALID_STORAGE_KEY`). Merchants can inject a custom private backend
  (e.g., private S3/GCS bucket) via `storageStrategy`.

**4. Entities, custom fields, and `EntityIdStrategy` normalization.**

- Three TypeORM entities extending `VendureEntity`: `EinvoiceDocument`, `EinvoiceCounter`, and
  `EinvoiceRefusal`, using unique `idempotencyKey` guards and transactional counter allocation inside
  `TransactionalConnection.withTransaction` (using in-process per-series serialization plus pessimistic write
  locks on MVCC databases such as PostgreSQL).
- Custom fields registered via `EinvoiceVendurePlugin`: `Customer.vatId` (`string`, `public: true`),
  `Order.vatId` (`string`, `public: true`), `Order.buyerReference` (`string`, `public: true`),
  `Order.regimeOverride` (`string`, `public: false`, `ui: { dashboard: false }`), and
  `Order.ossRateOverride` (`string`, `public: false`, `ui: { dashboard: false }`).
- External IDs (`orderId`, `fulfillmentId`, `refundId`) are normalized to stringified database IDs and
  decoded through the active `EntityIdStrategy` (`TestingEntityIdStrategy`, `AutoIncrementIdStrategy`,
  `UuidIdStrategy`).

**5. `plan` / commit split and `EinvoiceDryRunService`.**

- `EinvoiceService.planInvoiceForFulfillment` and `planCreditNoteForRefund` are strictly read-only: zero
  database writes, zero storage writes, zero `EventBus` publications, and zero counter increments, with
  injectable `vatIdVerifier` and `InvoiceRecordSource` overrides.
- `commitPlannedInvoice` and `commitPlannedCreditNote` execute numbering, serialization, optional ZUGFeRD
  PDF/A-3 embedding, private storage writes (with orphan cleanup on transaction failure), persistence, event
  emission, and optional opt-in Peppol delivery (`@normwerk/einvoice-delivery-peppol`).
- `EinvoiceDryRunService` executes `planInvoiceForFulfillment` across historical orders with an in-memory
  register and caching `VatIdVerifier` to produce a PII-free audit report.

**6. Explicit API security boundaries.**

- Vendure's `AuthGuard` does not enforce `apiType === "admin"` on custom REST controllers (`apiType ===
"custom"`), meaning a session created on the Shop API for a user with admin permissions would otherwise pass
  `@Allow(Permission.ReadOrder)`. `EinvoiceDownloadController` (`/einvoice-admin/documents/:id/:artifact`)
  explicitly checks `if (ctx.session?.apiType !== "admin") throw new ForbiddenError()` and sets
  `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
- Shop GraphQL `orderEinvoiceDocuments(orderCode: String!)` uses `@Allow(Permission.Owner)` and enforces
  customer ownership (`idsAreEqual(ctx.activeUserId, order.customer?.user?.id)`) or
  `configService.orderOptions.orderByCodeAccessStrategy.canAccessOrder(ctx, order)` for guests, throwing
  `ForbiddenError` for unauthorized callers or unknown order codes.

## Consequences

- `@normwerk/einvoice-commerce`, `@normwerk/einvoice-model`, `@normwerk/einvoice-xml`,
  `@normwerk/einvoice-cii`, `@normwerk/einvoice-ubl`, `@normwerk/einvoice-pdfa`, and
  `@normwerk/einvoice-delivery-peppol` remain 100% free of Vendure types or dependencies.
- Both unit tests (Vitest) and real-server E2E tests (`@vendure/testing` with `sql.js` and optional
  PostgreSQL hook) verify the complete order-to-invoice, security-boundary, credit-note, and dry-run flows.
