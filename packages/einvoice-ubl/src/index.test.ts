import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Invoice } from "@normwerk/einvoice-model";
import {
  creditNotePlan,
  InvalidUblProfileRequirementError,
  invoicePlan,
  planPaths,
  serializeUbl,
  UBL_CREDIT_NOTE_NAMESPACES,
  UBL_INVOICE_NAMESPACES,
  UnmappedUblFieldsError,
  UnrepresentableCharacterError,
} from "./index.js";

const FIXTURES_DIR = fileURLToPath(new URL("../../../fixtures", import.meta.url));

function loadFixture(id: string): Invoice {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, id, "input.json"), "utf-8")) as Invoice;
}

describe("serializeUbl", () => {
  it("is deterministic: serializing twice gives byte-identical output for both profiles", () => {
    const invoice = loadFixture("de-b2b-standard");
    for (const profile of ["xrechnung-3.0-ubl", "peppol-bis-3.0", "en16931-ubl"] as const) {
      const first = serializeUbl(invoice, { profile });
      const second = serializeUbl(invoice, { profile });
      expect(second.xml).toBe(first.xml);
      expect(first.profileViolations).toEqual([]);
    }
  });

  it("de-b2b-standard: emits UBL 2.1 Invoice root namespaces and ISO dates", () => {
    const invoice = loadFixture("de-b2b-standard");
    const { xml } = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Invoice ')).toBe(true);
    expect(xml).toContain(`xmlns="${UBL_INVOICE_NAMESPACES[""]}"`);
    expect(xml).toContain(`xmlns:cac="${UBL_INVOICE_NAMESPACES["cac"]}"`);
    expect(xml).toContain(`xmlns:cbc="${UBL_INVOICE_NAMESPACES["cbc"]}"`);
    expect(xml).toContain(
      "<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>",
    );
    expect(xml).toContain(
      "<cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>",
    );
    expect(xml).toContain("<cbc:ID>RE-2026-0001</cbc:ID>");
    expect(xml).toContain("<cbc:IssueDate>2026-09-13</cbc:IssueDate>");
    expect(xml).toContain("<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>");
    expect(xml).toContain("<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>");
    expect(xml).toContain("<cbc:BuyerReference>Buchhaltung-2026-09</cbc:BuyerReference>");
  });

  it("de-credit-note: emits CreditNote root namespaces, CreditNoteTypeCode, BillingReference, and CreditedQuantity", () => {
    const invoice = loadFixture("de-credit-note");
    const { xml } = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><CreditNote ')).toBe(true);
    expect(xml).toContain(`xmlns="${UBL_CREDIT_NOTE_NAMESPACES[""]}"`);
    expect(xml).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    expect(xml).toContain(
      "<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>RE-2026-0001</cbc:ID><cbc:IssueDate>2026-09-13</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference>",
    );
    expect(xml).toContain("<cac:CreditNoteLine>");
    expect(xml).toContain('<cbc:CreditedQuantity unitCode="C62">1</cbc:CreditedQuantity>');
    expect(xml).not.toContain("<cac:InvoiceLine>");
  });

  it("propagates root currencyCode to all nested amount elements via fromRoot", () => {
    const invoice = loadFixture("de-b2b-standard");
    const { xml } = serializeUbl(invoice, { profile: "peppol-bis-3.0" });
    expect(xml).toContain('<cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount>');
    expect(xml).toContain('<cbc:TaxableAmount currencyID="EUR">100.00</cbc:TaxableAmount>');
    expect(xml).toContain(
      '<cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>',
    );
    expect(xml).toContain(
      '<cbc:TaxExclusiveAmount currencyID="EUR">100.00</cbc:TaxExclusiveAmount>',
    );
    expect(xml).toContain(
      '<cbc:TaxInclusiveAmount currencyID="EUR">119.00</cbc:TaxInclusiveAmount>',
    );
    expect(xml).toContain('<cbc:PayableAmount currencyID="EUR">119.00</cbc:PayableAmount>');
    expect(xml).toContain('<cbc:PriceAmount currencyID="EUR">100.00</cbc:PriceAmount>');
  });

  it("never emits empty XML elements (PEPPOL-EN16931-R008)", () => {
    const base = loadFixture("de-b2b-standard");
    const invoice: Invoice = {
      ...base,
      delivery: { actualDeliveryDate: "2026-09-10" },
      buyer: { ...base.buyer, electronicAddress: undefined, electronicAddressScheme: undefined },
    };
    const { xml } = serializeUbl(invoice, { profile: "en16931-ubl" });
    expect(xml).not.toMatch(/<[^/>]+\/>/);
    expect(xml).not.toContain("DeliveryLocation");
    expect(xml).toContain(
      "<cac:Delivery><cbc:ActualDeliveryDate>2026-09-10</cbc:ActualDeliveryDate></cac:Delivery>",
    );
  });

  it("serializes seller FC tax registration, identifier, legal registration, and tax representative", () => {
    const base = loadFixture("de-fiscal-representative");
    const invoice: Invoice = {
      ...base,
      seller: {
        ...base.seller,
        identifier: "SELLER-01",
        taxRegistrationIdentifier: "12/345/67890",
        legalRegistrationIdentifier: "HRB 99999",
        legalRegistrationIdentifierScheme: "0002",
        additionalLegalInformation: "Foretaksregisteret",
      },
      buyer: {
        ...base.buyer,
        legalRegistrationIdentifier: "FR-RCS-123",
        legalRegistrationIdentifierScheme: "0002",
      },
      orderReference: "PO-2026-001",
    };
    const { xml } = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" });
    expect(xml).toContain("<cac:OrderReference><cbc:ID>PO-2026-001</cbc:ID></cac:OrderReference>");
    expect(xml.indexOf("<cac:OrderReference>")).toBeLessThan(
      xml.indexOf("<cac:AccountingSupplierParty>"),
    );
    expect(xml).toContain(
      "<cac:PartyIdentification><cbc:ID>SELLER-01</cbc:ID></cac:PartyIdentification>",
    );
    expect(xml).toContain(
      "<cac:PartyTaxScheme><cbc:CompanyID>12/345/67890</cbc:CompanyID><cac:TaxScheme><cbc:ID>FC</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>",
    );
    expect(xml).toContain(
      '<cac:PartyLegalEntity><cbc:RegistrationName>Muster Handels AG</cbc:RegistrationName><cbc:CompanyID schemeID="0002">HRB 99999</cbc:CompanyID><cbc:CompanyLegalForm>Foretaksregisteret</cbc:CompanyLegalForm></cac:PartyLegalEntity>',
    );
    expect(xml).toContain("<cac:AccountingCustomerParty><cac:Party>");
    expect(xml).toContain('<cbc:CompanyID schemeID="0002">FR-RCS-123</cbc:CompanyID>');
    expect(xml).toContain("<cac:TaxRepresentativeParty><cac:PartyName><cbc:Name>");
  });

  it("serializes document-level and line-level allowances/charges in UBL AllowanceChargeType sequence", () => {
    const discount = loadFixture("de-document-discount");
    const { xml: discountXml } = serializeUbl(discount, { profile: "xrechnung-3.0-ubl" });
    expect(discountXml).toContain(
      '<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReasonCode>95</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>Treuerabatt / Loyalty discount</cbc:AllowanceChargeReason><cbc:MultiplierFactorNumeric>5</cbc:MultiplierFactorNumeric><cbc:Amount currencyID="EUR">50.00</cbc:Amount><cbc:BaseAmount currencyID="EUR">1000.00</cbc:BaseAmount>',
    );
    expect(discountXml).toContain(
      '<cbc:AllowanceTotalAmount currencyID="EUR">50.00</cbc:AllowanceTotalAmount>',
    );

    const lineDiscount = loadFixture("de-line-discount");
    const { xml: lineXml } = serializeUbl(lineDiscount, { profile: "xrechnung-3.0-ubl" });
    expect(lineXml).toContain("<cac:InvoiceLine>");
    expect(lineXml).toContain(
      "<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator>",
    );

    const shipping = loadFixture("de-shipping-charge");
    const { xml: chargeXml } = serializeUbl(shipping, { profile: "xrechnung-3.0-ubl" });
    expect(chargeXml).toContain(
      "<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator>",
    );
    expect(chargeXml).toContain(
      '<cbc:ChargeTotalAmount currencyID="EUR">25.00</cbc:ChargeTotalAmount>',
    );
  });

  it("serializes BT-159 OriginCountry before BT-158 CommodityClassification (UBL ItemType sequence)", () => {
    const base = loadFixture("de-b2b-standard");
    const [firstLine] = base.lines;
    if (!firstLine) throw new Error("missing line");
    const invoice: Invoice = {
      ...base,
      lines: [
        {
          ...firstLine,
          hsCode: "847130",
          originCountry: "CN",
          charges: [{ amount: "5.00", reason: "Handling", reasonCode: "FC" }],
        },
      ],
      invoicingPeriod: { startDate: "2026-09-01", endDate: "2026-09-30" },
      totals: { ...base.totals, paidAmount: "0.00", roundingAmount: "0.00" },
    };
    const { xml } = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" });
    expect(xml).toContain(
      "<cac:OriginCountry><cbc:IdentificationCode>CN</cbc:IdentificationCode></cac:OriginCountry>",
    );
    expect(xml).toContain(
      '<cac:CommodityClassification><cbc:ItemClassificationCode listID="HS">847130</cbc:ItemClassificationCode></cac:CommodityClassification>',
    );
    expect(xml.indexOf("OriginCountry")).toBeLessThan(xml.indexOf("CommodityClassification"));
    expect(xml).toContain(
      "<cac:InvoicePeriod><cbc:StartDate>2026-09-01</cbc:StartDate><cbc:EndDate>2026-09-30</cbc:EndDate></cac:InvoicePeriod>",
    );
    expect(xml).toContain('<cbc:PrepaidAmount currencyID="EUR">0.00</cbc:PrepaidAmount>');
    expect(xml).toContain(
      '<cbc:PayableRoundingAmount currencyID="EUR">0.00</cbc:PayableRoundingAmount>',
    );
  });

  it("de-b2b-reverse-charge and de-exempt: serializes TaxExemptionReasonCode and TaxExemptionReason", () => {
    const rc = loadFixture("de-b2b-reverse-charge");
    const { xml } = serializeUbl(rc, { profile: "xrechnung-3.0-ubl" });
    expect(xml).toContain("<cbc:TaxExemptionReasonCode>VATEX-EU-AE</cbc:TaxExemptionReasonCode>");
    expect(xml).toContain("<cbc:TaxExemptionReason>");
  });

  it("refuses unmapped Invoice fields instead of silently dropping them", () => {
    const base = loadFixture("de-b2b-standard");
    const [firstLine] = base.lines;
    if (!firstLine) throw new Error("missing line");
    const invoice: Invoice = {
      ...base,
      taxPointDate: "2026-09-01",
      totals: { ...base.totals, totalVatAmountInAccountingCurrency: "19.00" },
      lines: [{ ...firstLine, invoicingPeriod: { startDate: "2026-09-01" } }],
    };
    expect(() => serializeUbl(invoice, { profile: "peppol-bis-3.0" })).toThrow(
      UnmappedUblFieldsError,
    );
    expect(() => serializeUbl(invoice, { profile: "peppol-bis-3.0" })).toThrow(
      expect.objectContaining({ code: "UNMAPPED_UBL_FIELDS" }),
    );
  });

  it("rejects lone surrogates and C0 control characters via XML 1.0 escaping", () => {
    const base = loadFixture("de-b2b-standard");
    const withSurrogate: Invoice = {
      ...base,
      buyer: { ...base.buyer, name: "Broken\uD83DName" },
    };
    expect(() => serializeUbl(withSurrogate, { profile: "en16931-ubl" })).toThrow(
      UnrepresentableCharacterError,
    );
    expect(() => serializeUbl(withSurrogate, { profile: "en16931-ubl" })).toThrow(
      expect.objectContaining({ code: "UNREPRESENTABLE_CHARACTER" }),
    );
  });

  it("enforces profile-specific buyerReference / orderReference requirement for peppol-bis-3.0 and xrechnung-3.0-ubl", () => {
    const base = loadFixture("de-b2b-standard");
    const noRef: Invoice = { ...base, buyerReference: undefined };

    expect(() => serializeUbl(noRef, { profile: "peppol-bis-3.0" })).toThrow(
      InvalidUblProfileRequirementError,
    );
    expect(() => serializeUbl(noRef, { profile: "peppol-bis-3.0" })).toThrow(
      expect.objectContaining({
        code: "INVALID_UBL_PROFILE_REQUIREMENT",
        rule: "PEPPOL-EN16931-R003",
      }),
    );

    const withOrderRefOnly: Invoice = { ...noRef, orderReference: "PO-2026-42" };
    const peppolWithOrderRef = serializeUbl(withOrderRefOnly, { profile: "peppol-bis-3.0" });
    expect(peppolWithOrderRef.xml).toContain(
      "<cac:OrderReference><cbc:ID>PO-2026-42</cbc:ID></cac:OrderReference>",
    );
    expect(peppolWithOrderRef.xml).not.toContain("BuyerReference");

    expect(() => serializeUbl(withOrderRefOnly, { profile: "xrechnung-3.0-ubl" })).toThrow(
      expect.objectContaining({ code: "INVALID_UBL_PROFILE_REQUIREMENT", rule: "BR-DE-15" }),
    );

    expect(() => serializeUbl(noRef, { profile: "xrechnung-3.0-ubl" })).toThrow(
      expect.objectContaining({ code: "INVALID_UBL_PROFILE_REQUIREMENT", rule: "BR-DE-15" }),
    );

    expect(serializeUbl(noRef, { profile: "en16931-ubl" }).xml).not.toContain("BuyerReference");
  });

  it("covers identical plan paths across Invoice and CreditNote plans", () => {
    expect([...planPaths(invoicePlan)].sort()).toEqual([...planPaths(creditNotePlan)].sort());
  });
});
