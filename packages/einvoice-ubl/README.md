# `@normwerk/einvoice-ubl`

Serializes an `Invoice` (`@normwerk/einvoice-model`) to OASIS UBL 2.1 XML (`Invoice` or `CreditNote`),
supporting Peppol BIS Billing 3.0 (`peppol-bis-3.0`), XRechnung 3.0 UBL (`xrechnung-3.0-ubl`), and
base EN 16931 UBL (`en16931-ubl`). Deterministic output (byte-stable for the same input — no `Date.now()`,
fixed element order from the UBL 2.1 XSD sequence, empty elements omitted).

Part of [normwerk/einvoice](https://github.com/normwerk/einvoice).

## License

MIT — see [`LICENSE`](LICENSE).
