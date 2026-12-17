import { describe, expect, it } from "vitest";
import { RecommandDeliveryProvider } from "../index.js";

const apiKey = process.env["RECOMMAND_API_KEY"];
const apiSecret = process.env["RECOMMAND_API_SECRET"];
const companyId = process.env["RECOMMAND_COMPANY_ID"];
const recipientPeppolId = process.env["RECOMMAND_RECIPIENT_PEPPOL_ID"];
const baseUrl = process.env["RECOMMAND_BASE_URL"];

const hasLiveConfig =
  Boolean(apiKey?.trim()) &&
  Boolean(apiSecret?.trim()) &&
  Boolean(companyId?.trim()) &&
  Boolean(recipientPeppolId?.trim()) &&
  recipientPeppolId?.includes(":");

function buildSyntheticUbl(
  documentNumber: string,
  recipientScheme: string,
  recipientId: string,
): string {
  const today = new Date().toISOString().slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${documentNumber}</cbc:ID>
  <cbc:IssueDate>${today}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>TEST-REF-01</cbc:BuyerReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cbc:EndpointID schemeID="9930">DE123456789</cbc:EndpointID>
      <cac:PostalAddress>
        <cbc:StreetName>Musterstrasse 1</cbc:StreetName>
        <cbc:CityName>Berlin</cbc:CityName>
        <cbc:PostalZone>10115</cbc:PostalZone>
        <cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>DE123456789</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>Musterfirma GmbH</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cbc:EndpointID schemeID="${recipientScheme}">${recipientId}</cbc:EndpointID>
      <cac:PostalAddress>
        <cbc:StreetName>Teststraat 1</cbc:StreetName>
        <cbc:CityName>Brussels</cbc:CityName>
        <cbc:PostalZone>1000</cbc:PostalZone>
        <cac:Country><cbc:IdentificationCode>BE</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>Test Buyer NV</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>
    <cac:PayeeFinancialAccount><cbc:ID>DE89370400440532013000</cbc:ID></cac:PayeeFinancialAccount>
  </cac:PaymentMeans>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">21.00</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">100.00</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">21.00</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>21</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">100.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">121.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">121.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>Synthetic Test Item</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>21</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="EUR">100.00</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>
</Invoice>`;
}

describe.skipIf(!hasLiveConfig)("RecommandDeliveryProvider live sandbox E2E", () => {
  it("looks up participant, sends synthetic UBL invoice, and queries status", async () => {
    const colon = recipientPeppolId?.indexOf(":") ?? -1;
    const scheme = (recipientPeppolId ?? "").slice(0, colon);
    const id = (recipientPeppolId ?? "").slice(colon + 1);
    const provider = new RecommandDeliveryProvider({
      apiKey: apiKey ?? "",
      apiSecret: apiSecret ?? "",
      companyId: companyId ?? "",
      ...(baseUrl ? { baseUrl } : {}),
    });

    const lookup = await provider.lookupParticipant(scheme, id);
    expect(lookup.participant).toBe(`${scheme}:${id}`);

    const documentNumber = `RE-LIVE-${Date.now()}`;
    const receipt = await provider.send({
      ublXml: buildSyntheticUbl(documentNumber, scheme, id),
      sender: { scheme: "9930", id: "DE123456789" },
      recipient: { scheme, id },
      documentKind: "invoice",
      documentNumber,
    });
    expect(["pending", "delivered", "not-on-peppol"]).toContain(receipt.status);

    if (receipt.transmissionId !== "") {
      const status = await provider.getStatus(receipt.transmissionId);
      expect(status.transmissionId).toBe(receipt.transmissionId);
      expect(["pending", "delivered", "failed"]).toContain(status.status);
    }
  }, 60_000);
});
