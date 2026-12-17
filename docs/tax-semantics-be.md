# Tax semantics — Belgium (BE, EU)

Back to [`docs/README.md`](README.md).

> **Not tax advice.** This document lists the VAT (btw / TVA) rules `@normwerk/einvoice-commerce` applies for a
> seller established in Belgium — one scenario per row, each with its Belgian/EU statutory source and
> the EN 16931 / Peppol BIS Billing 3.0 business rules it triggers — so that you and your tax advisor
> can verify them against your situation. Every row is executable:
> [`packages/einvoice-commerce/src/rules/be.ts`](../packages/einvoice-commerce/src/rules/be.ts)
> (`decideBelgianVatCategory()`, `resolveBelgianLineRate()`). Scope: Belgium as seller country. All
> identifiers are synthetic.

## Belgian Peppol BIS identifiers and rates

- **Enterprise number and VAT-ID (`0208`)**: Belgian enterprise numbers (KBO/BCE, `0208`) are 10 digits
  starting with `0` or `1` with a Mod-97 check (`97 - (Number(first8) % 97) === Number(last2)`).
  Belgian VAT numbers (`BE` + 10-digit KBO/BCE) follow the same Mod-97 check. When `0208` is used as
  the electronic address scheme (`BT-34-1`), `PEPPOL-COMMON-R043` enforces the KBO/BCE format; when
  a valid 10-digit KBO/BCE is supplied in `seller.legalRegistrationIdentifier` (`BT-30`) without a
  scheme, `buildInvoice` defaults `legalRegistrationIdentifierScheme` to `"0208"`.
- **Rates (`Art. 37 WBTW` + `Art. 1 KB nr. 20`)**: standard `21%`, reduced `12%` (`KB nr. 20 Tabel B`,
  including restaurant/catering services, social housing, and accommodation from 2026-03-01), and low
  `6%` (`KB nr. 20 Tabel A`).
- **Territorial scope**: Belgium has no special VAT territory exclusions under Directive 2006/112/EC
  Art. 6 (Baarle-Hertog, postcode `2340`, is inside the Belgian and EU VAT area).

## What an EN 16931 validator will not catch

Validators check XSD structure and EN 16931 / Peppol BIS Schematron rules, not Belgian VAT law:

- **Silent-acceptance / reverse-charge wording (`Art. 20 KB nr. 1`)**: Belgian law requires the
  exact statutory mention (_"Btw verlegd"_ / _"Autoliquidation"_) on domestic reverse-charge
  invoices and relies on the buyer's 1-month silent-acceptance / contestation window for invoice
  terms; EN 16931 checks only that `VATEX-EU-AE` / reason text is present, never whether the supply
  is eligible under `Art. 51 § 2 WBTW` / `KB nr. 1` or whether statutory wording matches Belgian
  administrative practice.
- **Rate tier assignment (`KB nr. 20`)**: a validator verifies that line and breakdown totals
  match `21%`, `12%`, or `6%`, not whether a product or service belongs in `Tabel A`, `Tabel B`,
  or the standard `21%` rate (including the 2026-03-01 change moving accommodation to `12%`).
- **Substantive exemption / zero-rating conditions**: whether goods physically left Belgium for
  another EU member state (`Art. 39bis WBTW`) or outside the EU (`Art. 39 WBTW`), or qualify for
  exemption (`Art. 44 WBTW`) or `Tabel C` zero-rating, must be verified outside the serializer.

## Scenario table

| #   | Scenario                             | Seller             | Buyer                               | Supply                                                    | Regime                                 | Category (BT-118)                                         | Rate (BT-119)     | Exemption (BT-120/121)                                                   | Key mandatory fields / rules                                                   | Norm source                                     |
| --- | ------------------------------------ | ------------------ | ----------------------------------- | --------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| 1   | BE → BE, standard rate               | BE, `BE0200065765` | BE B2B or B2C                       | Goods or services                                         | Domestic                               | **S**                                                     | 21%               | —                                                                        | Seller VAT-ID (`BT-31`), KBO/BCE (`BT-30` / `0208` if given)                   | `Art. 37 WBTW`, `Art. 1 KB nr. 20`              |
| 2   | BE → BE, reduced / low rate          | BE, `BE0200065765` | BE B2B or B2C                       | `Tabel B` (`12%`) or `Tabel A` (`6%`)                     | Domestic                               | **S**                                                     | 12% / 6%          | —                                                                        | `taxRateKind: "reduced"` (`12%`) or `"low"` (`6%`)                             | `KB nr. 20 Tabel A` (`6%`), `Tabel B` (`12%`)   |
| 3   | BE → EU B2B, goods                   | BE, `BE0200065765` | Other EU B2B with valid VIES VAT-ID | Goods dispatched to another EU member state               | Intra-EU                               | **K**                                                     | 0%                | BT-121 `VATEX-EU-IC`                                                     | Buyer VAT-ID (`BT-48`, non-BE), VIES or `intra-eu-confirmed`, `BT-72`, `BT-80` | `Art. 39bis WBTW`, Art. 138 VAT Directive       |
| 4   | BE → non-EU goods                    | BE, `BE0200065765` | Non-EU buyer (e.g. GB, CH, NO)      | Goods exported outside the EU                             | Export                                 | **G**                                                     | 0%                | BT-121 `VATEX-EU-G`                                                      | Deliver-to country outside the EU (`EXPORT_DELIVERED_IN_EU` otherwise)         | `Art. 39 WBTW`                                  |
| 5   | BE → BE B2B, domestic reverse charge | BE, `BE0200065765` | BE B2B                              | Domestic reverse-charge supply, explicit override         | Domestic reverse charge                | **AE**                                                    | 0%                | BT-121 `VATEX-EU-AE`                                                     | Buyer VAT-ID or legal registration ID (`BR-AE-02`), _"Btw verlegd"_            | `Art. 51 § 2 WBTW`, `Art. 20 KB nr. 1`          |
| 6   | BE → BE, domestic exempt             | BE, `BE0200065765` | BE B2B or B2C                       | Exempt domestic supply, explicit override                 | Domestic exempt                        | **E**                                                     | 0%                | Caller-supplied BT-120 (`reasonText`) and optional BT-121 (`reasonCode`) | `BR-E-10`                                                                      | `Art. 44 WBTW`                                  |
| 7   | BE → EU B2C distance sale (OSS)      | BE, `BE0200065765` | EU B2C                              | Goods, `ossRegistered: true`                              | OSS one-stop-shop                      | **S**                                                     | `ossRateOverride` | —                                                                        | Goods only, destination rate via `ossRateOverride`                             | `Art. 58quater WBTW`, Art. 33 VAT Directive     |
| 8   | BE → BE, domestic zero-rated         | BE, `BE0200065765` | BE B2B or B2C                       | Zero-rated domestic supply (`Tabel C`), explicit override | Domestic zero-rated                    | **Z**                                                     | 0%                | None (`BR-Z-10` forbids BT-120/121)                                      | `BR-Z-01..10`                                                                  | `KB nr. 20 Tabel C`                             |
| 9   | Mixed domestic rates                 | BE, `BE0200065765` | BE B2B or B2C                       | Basket mixing `21%`, `12%`, and `6%` lines                | Domestic                               | **S**                                                     | 21% / 12% / 6%    | —                                                                        | Multiple `BG-23` VAT breakdowns                                                | `Art. 37 WBTW`, `KB nr. 20`                     |
| 10  | Credit note                          | BE, `BE0200065765` | Same as original                    | Return or adjustment (type code `381`)                    | Follows corrected invoice              | Same as original                                          | Same as original  | Same as original                                                         | Preceding invoice reference (`BT-25`)                                          | `WBTW`, EN 16931                                |
| 12  | BE → EU B2B service                  | BE, `BE0200065765` | Other EU B2B                        | Cross-border service                                      | Intra-EU reverse charge                | **AE** (only with `reverse-charge-cross-border` override) | 0%                | BT-121 `VATEX-EU-AE`                                                     | Buyer VAT-ID (`BT-48`) required (`MISSING_BUYER_VAT_ID_CROSS_BORDER_SERVICE`)  | `Art. 21 § 2 WBTW`, Art. 44 + 196 VAT Directive |
| 13  | BE → non-EU B2B service              | BE, `BE0200065765` | Non-EU B2B                          | Cross-border service                                      | Refused (`NON_EU_SERVICE_UNSUPPORTED`) | —                                                         | —                 | —                                                                        | Contested category across EU guidance                                          | `Art. 21 § 2 WBTW`                              |
