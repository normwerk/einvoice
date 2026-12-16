# Nordic commerce conformance fixtures (`NO`, `DK`, `SE`)

Synthetic `CommerceInvoiceInput` fixtures for Norwegian, Danish, and Swedish sellers (`AGENTS.md` §5.2).
`pnpm conformance:nordics` builds each fixture via `buildInvoice()`, serializes it to UBL 2.1 via
`serializeUbl(..., { profile: "peppol-bis-3.0" })`, asserts byte-identical determinism across two runs,
and validates all 18 documents against Helger `phive` (Peppol BIS Billing 3.0).
