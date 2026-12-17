# Tax semantics — The Netherlands (NL, EU)

Back to [`docs/README.md`](README.md).

> **Not tax advice.** This document lists the VAT (btw) rules `@normwerk/einvoice-commerce` applies for a
> seller established in the Netherlands — one scenario per row, each with its Dutch/EU statutory source
> and the EN 16931 / Peppol BIS Billing 3.0 business rules it triggers — so that you and your tax advisor
> can verify them against your situation. Every row is executable:
> [`packages/einvoice-commerce/src/rules/nl.ts`](../packages/einvoice-commerce/src/rules/nl.ts)
> (`decideDutchVatCategory()`, `resolveDutchLineRate()`). Scope: the Netherlands as seller country. All
> identifiers are synthetic.

## Dutch Peppol BIS rules, identifiers, and rates

- **Mandatory legal registration (`NL-R-003` / `NL-R-005`)**: under Peppol BIS Billing 3.0, a Dutch
  seller must supply `legalRegistrationIdentifier` (`BT-30`) with scheme `"0106"` (8-digit KvK-nummer,
  syntax-only per `PEPPOL-COMMON-R054`) or `"0190"` (20-digit Logius OIN, per `PEPPOL-COMMON-R055`).
  Any other scheme is refused. When a Dutch buyer (`countryCode === "NL"`) supplies
  `legalRegistrationIdentifier` (`BT-47`) under `PEPPOL_BIS`, the same `"0106"` / `"0190"` validation
  applies (`NL-R-005`).
- **VAT-ID (`btw-id` vs `omzetbelastingnummer`)**: `NL` + 9 digits + `B` + `01`–`99`. Accepts both the
  corporate/RSIN `omzetbelastingnummer` (11-proef) and the post-2020 sole-proprietor `btw-id` (ISO 7064
  Mod 97-10 with in-place letter substitution `N=23, L=21, B=11`, without IBAN rearrangement).
- **Payment instructions and payment means (`NL-R-007` / `NL-R-008`)**: when `seller.countryCode === "NL"`
  under `PEPPOL_BIS` and `amountDueForPayment > 0.00`, `input.payment` is mandatory (`NL-R-007`). When
  both seller and buyer are in `NL` and `input.payment` is present, `payment.means` (`BT-81`) must be
  one of `30`, `48`, `49`, `57`, `58`, or `59` (`NL-R-008`).
- **Rates (`Wet OB 1968`)**: standard `21%` (`Art. 9 lid 1`) and reduced `9%` (`Art. 9 lid 2 onder a` +
  `Tabel I`). The Netherlands has no third positive rate, so `taxRateKind: "low"` is refused
  (`UNSUPPORTED_RATE_KIND`).
- **Special VAT territories (BES islands)**: Bonaire, Sint Eustatius and Saba (`BQ`, and `NL` postcodes
  `0000 AA – 0999 ZZ`) lie outside the EU VAT area under Directive 2006/112/EC Art. 6 and are refused as
  `SPECIAL_VAT_TERRITORY`.

## What an EN 16931 validator will not catch

Validators check XSD structure and EN 16931 / Peppol BIS Schematron rules, not Dutch VAT law:

- **2026 lodging VAT increase (`21%`)**: effective 2026-01-01, short-stay lodging moved from `Tabel I`
  (`9%`) to the standard rate (`21%`). A validator confirms arithmetic at `9%` or `21%` without knowing
  which rate applies to the item supplied.
- **`btw-id` vs `omzetbelastingnummer`**: both follow `NL\d{9}B(0[1-9]|[1-9]\d)`. Peppol validators do not
  check check-digits or whether a sole proprietor mistakenly put their internal `omzetbelastingnummer`
  (BSN-derived) on an invoice instead of their `btw-id`; `validateNlVatId()` enforces the checksum
  rules for both, while using the right number type stays the merchant's responsibility.
- **Substantive exemption / reverse-charge / zero-rate eligibility**: whether goods were exported
  (`Tabel II onderdeel a post 2`), supplied intra-EU (`Tabel II onderdeel a post 6`), zero-rated
  (`Tabel II`), exempt (`Art. 11 Wet OB 1968`), or domestically reverse-charged (`Art. 12 lid 5 Wet OB
1968` / `Art. 24ba–24bb Uitvoeringsbesluit OB 1968`) is not verified by a validator.

## Scenario table

| #   | Scenario                             | Seller                               | Buyer                               | Supply                                            | Regime                                 | Category (BT-118)                                         | Rate (BT-119)     | Exemption (BT-120/121)                                                   | Key mandatory fields / rules                                                   | Norm source                                                       |
| --- | ------------------------------------ | ------------------------------------ | ----------------------------------- | ------------------------------------------------- | -------------------------------------- | --------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 1   | NL → NL, standard rate               | NL, `NL123456782B01`, KvK `12345678` | NL B2B or B2C                       | Goods or services                                 | Domestic                               | **S**                                                     | 21%               | —                                                                        | Seller KvK/OIN (`BT-30`, `NL-R-003`), payment (`NL-R-007`/`NL-R-008`)          | `Art. 9 lid 1 Wet OB 1968`                                        |
| 2   | NL → NL, reduced rate                | NL, `NL123456782B01`                 | NL B2B or B2C                       | Food, books, medicines (`Tabel I`)                | Domestic                               | **S**                                                     | 9%                | —                                                                        | `taxRateKind: "reduced"` (`"low"` refused)                                     | `Art. 9 lid 2 onder a` + `Tabel I Wet OB 1968`                    |
| 3   | NL → EU B2B, goods                   | NL, `NL123456782B01`                 | Other EU B2B with valid VIES VAT-ID | Goods dispatched to another EU member state       | Intra-EU                               | **K**                                                     | 0%                | BT-121 `VATEX-EU-IC`                                                     | Buyer VAT-ID (`BT-48`, non-NL), VIES or `intra-eu-confirmed`, `BT-72`, `BT-80` | `Tabel II onderdeel a post 6 Wet OB 1968`, Art. 138 VAT Directive |
| 4   | NL → non-EU goods                    | NL, `NL123456782B01`                 | Non-EU buyer (e.g. CH, GB, NO)      | Goods exported outside the EU                     | Export                                 | **G**                                                     | 0%                | BT-121 `VATEX-EU-G`                                                      | Deliver-to country outside the EU (`EXPORT_DELIVERED_IN_EU` otherwise)         | `Tabel II onderdeel a post 2 Wet OB 1968`                         |
| 5   | NL → NL B2B, domestic reverse charge | NL, `NL123456782B01`                 | NL B2B                              | Domestic reverse-charge supply, explicit override | Domestic reverse charge                | **AE**                                                    | 0%                | BT-121 `VATEX-EU-AE`                                                     | Buyer VAT-ID or legal registration ID (`BR-AE-02`), _"Btw verlegd"_            | `Art. 12 lid 5 Wet OB 1968`, `Art. 24ba–24bb Uitv.besl. OB 1968`  |
| 6   | NL → NL, domestic exempt             | NL, `NL123456782B01`                 | NL B2B or B2C                       | Exempt domestic supply, explicit override         | Domestic exempt                        | **E**                                                     | 0%                | Caller-supplied BT-120 (`reasonText`) and optional BT-121 (`reasonCode`) | `BR-E-10`                                                                      | `Art. 11 Wet OB 1968`                                             |
| 7   | NL → EU B2C distance sale (OSS)      | NL, `NL123456782B01`                 | EU B2C                              | Goods, `ossRegistered: true`                      | OSS one-stop-shop                      | **S**                                                     | `ossRateOverride` | —                                                                        | Goods only, destination rate via `ossRateOverride`                             | `Art. 28sd–28se Wet OB 1968`, Art. 33 VAT Directive               |
| 8   | NL → NL, domestic zero-rated         | NL, `NL123456782B01`                 | NL B2B or B2C                       | Zero-rated domestic supply, explicit override     | Domestic zero-rated                    | **Z**                                                     | 0%                | None (`BR-Z-10` forbids BT-120/121)                                      | `BR-Z-01..10`                                                                  | `Tabel II Wet OB 1968`                                            |
| 9   | Mixed domestic rates                 | NL, `NL123456782B01`                 | NL B2B or B2C                       | Basket mixing `21%` and `9%` lines                | Domestic                               | **S**                                                     | 21% / 9%          | —                                                                        | Multiple `BG-23` VAT breakdowns                                                | `Art. 9 Wet OB 1968`                                              |
| 10  | Credit note                          | NL, `NL123456782B01`                 | Same as original                    | Return or adjustment (type code `381`)            | Follows corrected invoice              | Same as original                                          | Same as original  | Same as original                                                         | Preceding invoice reference (`BT-25`)                                          | `Wet OB 1968`, EN 16931                                           |
| 12  | NL → EU B2B service                  | NL, `NL123456782B01`                 | Other EU B2B                        | Cross-border service                              | Intra-EU reverse charge                | **AE** (only with `reverse-charge-cross-border` override) | 0%                | BT-121 `VATEX-EU-AE`                                                     | Buyer VAT-ID (`BT-48`) required (`MISSING_BUYER_VAT_ID_CROSS_BORDER_SERVICE`)  | `Art. 6 lid 1 Wet OB 1968`, Art. 44 + 196 VAT Directive           |
| 13  | NL → non-EU B2B service              | NL, `NL123456782B01`                 | Non-EU B2B                          | Cross-border service                              | Refused (`NON_EU_SERVICE_UNSUPPORTED`) | —                                                         | —                 | —                                                                        | Contested category across EU guidance                                          | `Art. 6 Wet OB 1968`                                              |
