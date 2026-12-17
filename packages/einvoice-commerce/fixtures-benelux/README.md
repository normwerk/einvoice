# Benelux commerce conformance fixtures (`BE`, `NL`)

Synthetic `CommerceInvoiceInput` fixtures for Belgian and Dutch sellers.
`pnpm conformance:benelux` builds each fixture via `buildInvoice()`, serializes it to UBL 2.1 via
`serializeUbl(..., { profile: "peppol-bis-3.0" })`, asserts byte-identical determinism across two runs,
and validates all 16 documents (14 commerce fixtures + 2 Medusa Benelux samples) against Helger `phive`
(Peppol BIS Billing 3.0).
