# ADR-007: Peppol Access Point delivery (`@normwerk/einvoice-delivery-peppol`)

**Status:** Accepted — 2026-12-17

Back to [`docs/adr/README.md`](README.md) · [`docs/README.md`](../README.md).

## Context

`@normwerk/einvoice-model`, `@normwerk/einvoice-xml`, `@normwerk/einvoice-cii`, `@normwerk/einvoice-ubl`,
and `@normwerk/einvoice-commerce` are strictly pure, zero-network packages (ADR-001). Sending an issued
Peppol BIS Billing 3.0 UBL document over the Peppol AS4 network requires HTTP I/O, credentials, SMP
participant lookup, status polling, and webhook signature verification — responsibilities that belong
outside the pure core and outside platform adapters' tax/mapping layers.

Before implementing a reference Access Point client, an evaluation compared candidate providers
(`Recommand.eu`, `e-invoice.be`, and `Storecove`) on technical criteria: availability of a developer
sandbox/playground without bespoke commercial gating, REST API coverage for SMP lookup + UBL XML
submission + delivery status inspection, AS4 receipt signal visibility, and webhook authentication.

## Decision

**1. Separate ESM package with zero third-party HTTP dependencies.**
Create `@normwerk/einvoice-delivery-peppol` depending only on `@normwerk/einvoice-model` (for
`EinvoiceError`), using Node 22 standard `fetch` and `node:crypto` (`MIT` closure preserved).

**2. `DeliveryProvider` contract (`src/provider.ts`).**
Define a provider-agnostic interface (`name`, `lookupParticipant`, `send`, `getStatus`) with explicit
`DeliveryStatus` (`"pending" | "delivered" | "failed" | "not-on-peppol"`), `DeliveryRequest`,
`ParticipantLookupResult`, `DeliveryReceipt`, `DeliveryStatusResult`, and typed `DeliveryError` codes
(`DeliveryErrorCode`), alongside an in-memory `MockDeliveryProvider` for adapter unit tests.

**3. Reference provider: `RecommandDeliveryProvider` (evaluation verdict).**
`Recommand.eu` was selected over `e-invoice.be` and `Storecove` as the reference provider because it
exposes a self-service test environment and a clean REST API covering all four required operations:

- SMP participant and document-type lookup (`POST /api/v1/verify` and
  `POST /api/v1/verify-document-support`);
- Raw UBL XML submission (`POST /api/v1/{companyId}/send` with optional `Idempotency-Key` header and
  Basic Auth);
- Transmitted document status polling including `deliveries[]` and `receivedPeppolSignalMessage`
  (`GET /api/v1/documents/{id}`);
- Constant-time HMAC-SHA256 webhook verification (`verifyRecommandWebhookSignature` using
  `crypto.timingSafeEqual` on `sha256=<hex>`).

`e-invoice.be` and `Storecove` remain straightforward to support via additional `DeliveryProvider`
implementations without changing the adapter contract.

**4. Opt-in, persist-first, and no email fallback in `@normwerk/einvoice-medusa`.**

- Delivery is **disabled by default** (`delivery` option omitted or `enabled !== true`). It activates
  only when `delivery.enabled === true` and `delivery.provider` is configured, and only for UBL
  (`PEPPOL_BIS`) documents whose recipient carries a non-email Peppol EAS scheme
  (`electronicAddressScheme !== "EM"`).
- The adapter persists the issued XML document and records `EinvoiceDocument` **first**, then invokes
  `delivery.provider.send(...)`. A `DeliveryError` records `delivery_status = "failed"` and
  `delivery_error` on the document row without deleting or rolling back the stored invoice.
- When SMP lookup reports the recipient is not registered or does not support the document type,
  `RecommandDeliveryProvider` sends nothing and returns `status: "not-on-peppol"`. There is **no
  automatic email fallback** — the XML remains stored for download via the Admin and Store APIs.

**5. Data protection (GDPR / AVV / DPA).**
When Peppol delivery is enabled, invoice payloads (including buyer name, address, VAT-ID, and Peppol
participant identifier) are transmitted directly from the merchant's server to the configured Access
Point provider. The merchant contracts directly with that Access Point provider and concludes a Data
Processing Agreement (AVV / DPA, Art. 28 GDPR) directly with them; normwerk does not relay or process
any invoice data.

## Consequences

- `@normwerk/einvoice-commerce`, `@normwerk/einvoice-model`, `@normwerk/einvoice-xml`,
  `@normwerk/einvoice-cii`, and `@normwerk/einvoice-ubl` remain 100% pure with zero network I/O.
- Recorded replay fixtures verify SMP hit/miss/unsupported-doctype, AS4 delivery polling, error
  mapping (`401`, `422`, `429`, `5xx`, timeouts, malformed JSON), and webhook HMAC verification in CI,
  paired with a credential-gated live sandbox E2E test.
- Merchants not using Peppol delivery experience zero behavior change and zero new network calls.

## Alternatives considered

- **Placing `DeliveryProvider` inside `@normwerk/einvoice-commerce`** — rejected: violates ADR-001's
  strict no-I/O boundary for the commerce core.
- **Event-only delivery recipe without a package** — rejected: leaves merchants without a typed,
  tested reference client, SMP pre-check, status persistence, or Admin UI visibility.
- **Automatic email fallback on `not-on-peppol`** — rejected: Peppol BIS 3.0 routing requires an
  explicit recipient EAS identifier, and silently emailing XML changes delivery semantics without
  merchant consent.
