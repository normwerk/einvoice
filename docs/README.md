# Documentation index

Root index for this repository's documentation. Rules for what belongs in these pages are in `AGENTS.md` §1
and §12.

## Status

v0.2.2 was released on 2026-12-17 (previous releases: v0.2.1 on 2026-12-17, v0.2.0 on 2026-12-17, v0.1.1 on 2026-12-16, v0.1.0 on 2026-10-24): the core packages, UBL 2.1, Peppol Access Point delivery, and both the Medusa v2 and Vendure v3 plugins are on npm as `@normwerk/*`
([GitHub release](https://github.com/normwerk/einvoice/releases/tag/v0.2.2), with the conformance report run
against the tag). The documentation of the released version is published at
[normwerk.dev/einvoice/docs](https://normwerk.dev/einvoice/docs/).

**Using the core SDK directly, or integrating `@normwerk/einvoice-medusa` / `@normwerk/einvoice-vendure`?** Start at [`docs/quickstart-standalone.md`](quickstart-standalone.md), [`docs/quickstart-medusa.md`](quickstart-medusa.md), or
[`docs/quickstart-vendure.md`](quickstart-vendure.md) instead of reading this whole index — everything below
is for people working on this repo itself. To see what the Medusa plugin would do with your own past orders
before you turn it on: [`docs/dry-run.md`](dry-run.md).

## `einvoice-model`

Generated EN 16931 types, code lists, and JSON Schema (`AGENTS.md` §6, ADR-002). Regenerate after editing
`tools/codegen/model/terms.mjs` or updating a vendored artifact:

```bash
pnpm codegen:model
```

Coverage note: the model has 128 BT/BG terms — every term with its own explicit business rule in the base
EN 16931 CII Schematron, the ones the XRechnung rules require, and the first two address lines of each
address — enough to model every scenario in `docs/tax-semantics.md`, not yet the full ~155/35 BT/BG set (a
third address line and several optional groups are missing). See the coverage note at the top of
`tools/codegen/model/terms.mjs` for specifics and why.

Every generated field cites its BT/BG number and is cross-checked against the vendored artifact text before
generation — `tools/codegen/model/generate.mjs` refuses to run if a curated term's name doesn't actually
appear next to that number in the source.

## Conformance validators

`docker/` holds the Docker setup for the official validators (KoSIT Validator for XRechnung CII/UBL,
Helger `phive` for Peppol BIS Billing 3.0, Mustang for ZUGFeRD/Factur-X, veraPDF for PDF/A-3b), pinned
by digest/hash in `docker/images.lock` (`AGENTS.md` §7). Build once, then validate a file:

```bash
docker compose -f docker/compose.conformance.yml build
pnpm conformance validate [--validator kosit|phive] <file.xml|file.pdf>
```

Without `--validator`, XML files carrying the Peppol BIS Billing 3.0 customization ID route to `phive`,
and XRechnung / CII XML files route to `kosit`.

This is the single-file entry point: one file in, one machine-readable JSON report out. The full suite across
all conformance levels (`AGENTS.md` §8), fixtures, differential oracles, and round-trip checks runs via
`pnpm conformance:*` and `node tools/conformance/release-report.mjs`.

## End-to-end suite

[`docs/e2e.md`](e2e.md) — `pnpm e2e` runs a real Medusa v2 store (installed from a disposable local
registry, never workspace-linked) through a real order, checking the resulting e-invoice against the same
KoSIT/veraPDF validators the fixture suite uses. Proves wiring — that a real order's data reaches
the plugin and comes back out correctly — not tax semantics, which stays the fixture-driven tax-matrix's
job.

## Fixtures

[`fixtures/`](../fixtures/README.md) holds the base scenario fixtures: 6 DE VAT scenarios, each an
`Invoice` (model form) plus a `scenario.md` explaining the applicable BR-\* rules and norm source.
Cross-referenced with [`docs/tax-semantics.md`](tax-semantics.md).

## Structure

- [`docs/sources.md`](sources.md) — official artifacts used for code generation: URL, version, hash, licence, vendoring decision (populated by the artifact-licensing spike).
- [`docs/conventions.md`](conventions.md) — the short internal references found in code comments and commit
  messages, and why these pages never use them.
- [`docs/domain-glossary.md`](domain-glossary.md) — EN 16931 domain conventions and pitfalls (AGENTS.md §2).
- [`docs/mapping-reference.md`](mapping-reference.md) — model → CII XPath mapping, generated from
  `packages/einvoice-cii/src/generated/plan.ts`.
- [`docs/mapping-reference-medusa.md`](mapping-reference-medusa.md) — the adapter side: which Medusa
  order/customer field, or which `einvoice-medusa` module option, each BT/BG comes from. Hand-written,
  not generated.
- [`docs/dry-run.md`](dry-run.md) — the plugin over past orders, issuing nothing: how to run it, how to read
  the report, what it does not assess.
- [`docs/tax-semantics.md`](tax-semantics.md) — the German VAT rules applied, one scenario per row with legal
  sources; what the validators do not catch. Not tax advice.
- [`docs/tax-semantics-no.md`](tax-semantics-no.md) — Norway (non-EU EEA) MVA rules applied. Not tax advice.
- [`docs/tax-semantics-dk.md`](tax-semantics-dk.md) — Denmark VAT rules applied. Not tax advice.
- [`docs/tax-semantics-se.md`](tax-semantics-se.md) — Sweden VAT rules applied. Not tax advice.
- [`docs/tax-semantics-be.md`](tax-semantics-be.md) — Belgium VAT rules applied. Not tax advice.
- [`docs/tax-semantics-nl.md`](tax-semantics-nl.md) — The Netherlands VAT rules applied. Not tax advice.
- [`docs/supported-countries.md`](supported-countries.md) — the seller, buyers and territories this release
  supports and refuses, generated from `packages/einvoice-commerce/src/supported-jurisdictions.ts`.
- [`docs/test-cases.md`](test-cases.md) — test catalog by suite.
- [`docs/manual-testing.md`](manual-testing.md) — scenarios that cannot be automated.
- [`docs/e2e.md`](e2e.md) — `pnpm e2e`: a real Medusa v2 store, installed from a disposable registry, run
  through a real order and checked against the real conformance validators.
- [`docs/adr/`](adr/README.md) — architecture decision records (ADR-001…008).
- `docs/features/<feature>.md` — per-feature docs, added as features ship.
  - [`docs/features/einvoice-medusa.md`](features/einvoice-medusa.md) — File Module storage, the admin
    "E-Invoices" widget, the Store API download endpoint, an invoice per fulfillment, optional Peppol
    delivery (`@normwerk/einvoice-delivery-peppol`), and the events and order link a shop's own code builds on.
- [`docs/quickstart-standalone.md`](quickstart-standalone.md) — use `@normwerk/einvoice-commerce`, `@normwerk/einvoice-cii`, `@normwerk/einvoice-ubl`, and `@normwerk/einvoice-pdfa` directly in TypeScript without Medusa or Vendure.
- [`docs/quickstart-medusa.md`](quickstart-medusa.md) — install and configure `einvoice-medusa` in a real
  Medusa v2 project, verified end to end.
- [`docs/quickstart-vendure.md`](quickstart-vendure.md) — install and configure `einvoice-vendure` in a real
  Vendure v3 project, verified end to end.
