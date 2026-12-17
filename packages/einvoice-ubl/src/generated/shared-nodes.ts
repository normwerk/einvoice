/**
 * Shared UBL 2.1 serialization plan subtrees (`Invoice` and `CreditNote`).
 *
 * Every element path and `<xsd:sequence>` order is checked against the vendored
 * OASIS UBL 2.1 XSDs (`artifacts/ubl-2.1/schema/`) and ConnectingEurope
 * `validation-1.3.16` Schematron (`artifacts/ubl-2.1/schematron/`).
 */
import type { PlanNode, QName } from "@normwerk/einvoice-xml";

export const ubl = (local: string): QName => ({ local });
export const cac = (local: string): QName => ({ prefix: "cac", local });
export const cbc = (local: string): QName => ({ prefix: "cbc", local });

const VAT_SCHEME_ID = "VAT";
const FC_SCHEME_ID = "FC";

export function currencyAttr() {
  return { name: "currencyID", fromRoot: "currencyCode" } as const;
}

function taxCategoryNode(
  idFrom: string,
  percentFrom: string,
  idBt: string,
  percentBt: string,
): PlanNode {
  return {
    kind: "element",
    name: cac("TaxCategory"),
    children: [
      { kind: "value", name: cbc("ID"), from: idFrom, bt: idBt },
      { kind: "value", name: cbc("Percent"), from: percentFrom, format: "amount", bt: percentBt },
      {
        kind: "element",
        name: cac("TaxScheme"),
        children: [{ kind: "value", name: cbc("ID"), literal: VAT_SCHEME_ID }],
      },
    ],
  };
}

function allowanceChargeNode(isCharge: boolean): PlanNode {
  // AllowanceChargeType sequence (UBL-CommonAggregateComponents-2.1.xsd):
  // ChargeIndicator, AllowanceChargeReasonCode, AllowanceChargeReason,
  // MultiplierFactorNumeric, ..., Amount, BaseAmount, ..., TaxCategory.
  return {
    kind: "repeat",
    name: cac("AllowanceCharge"),
    from: isCharge ? "documentLevelCharges" : "documentLevelAllowances",
    children: [
      { kind: "value", name: cbc("ChargeIndicator"), literal: isCharge ? "true" : "false" },
      {
        kind: "value",
        name: cbc("AllowanceChargeReasonCode"),
        from: "reasonCode",
        bt: isCharge ? "BT-105" : "BT-98",
      },
      {
        kind: "value",
        name: cbc("AllowanceChargeReason"),
        from: "reason",
        bt: isCharge ? "BT-104" : "BT-97",
      },
      {
        kind: "value",
        name: cbc("MultiplierFactorNumeric"),
        from: "calculationPercent",
        format: "amount",
        bt: isCharge ? "BT-101" : "BT-94",
      },
      {
        kind: "value",
        name: cbc("Amount"),
        from: "amount",
        format: "amount",
        attributes: [currencyAttr()],
        bt: isCharge ? "BT-99" : "BT-92",
      },
      {
        kind: "value",
        name: cbc("BaseAmount"),
        from: "baseAmount",
        format: "amount",
        attributes: [currencyAttr()],
        bt: isCharge ? "BT-100" : "BT-93",
      },
      taxCategoryNode("vatCategoryCode", "vatRate", isCharge ? "BT-102" : "BT-95", isCharge ? "BT-103" : "BT-96"),
    ],
  };
}

function lineAllowanceChargeNode(isCharge: boolean): PlanNode {
  return {
    kind: "repeat",
    name: cac("AllowanceCharge"),
    from: isCharge ? "charges" : "allowances",
    children: [
      { kind: "value", name: cbc("ChargeIndicator"), literal: isCharge ? "true" : "false" },
      {
        kind: "value",
        name: cbc("AllowanceChargeReasonCode"),
        from: "reasonCode",
        bt: isCharge ? "BT-145" : "BT-140",
      },
      {
        kind: "value",
        name: cbc("AllowanceChargeReason"),
        from: "reason",
        bt: isCharge ? "BT-144" : "BT-139",
      },
      {
        kind: "value",
        name: cbc("MultiplierFactorNumeric"),
        from: "calculationPercent",
        format: "amount",
        bt: isCharge ? "BT-143" : "BT-138",
      },
      {
        kind: "value",
        name: cbc("Amount"),
        from: "amount",
        format: "amount",
        attributes: [currencyAttr()],
        bt: isCharge ? "BT-141" : "BT-136",
      },
      {
        kind: "value",
        name: cbc("BaseAmount"),
        from: "baseAmount",
        format: "amount",
        attributes: [currencyAttr()],
        bt: isCharge ? "BT-142" : "BT-137",
      },
    ],
  };
}

function sellerPartyNode(): PlanNode {
  // PartyType sequence: EndpointID, PartyIdentification, PartyName, PostalAddress,
  // PartyTaxScheme, PartyLegalEntity, Contact.
  return {
    kind: "element",
    name: cac("AccountingSupplierParty"),
    from: "seller",
    children: [
      {
        kind: "element",
        name: cac("Party"),
        children: [
          {
            kind: "value",
            name: cbc("EndpointID"),
            from: "electronicAddress",
            attributes: [{ name: "schemeID", from: "electronicAddressScheme" }],
            bt: "BT-34",
          },
          {
            kind: "element",
            name: cac("PartyIdentification"),
            from: "identifier",
            children: [{ kind: "value", name: cbc("ID"), from: "", bt: "BT-29" }],
          },
          {
            kind: "element",
            name: cac("PostalAddress"),
            children: [
              { kind: "value", name: cbc("StreetName"), from: "addressLine1", bt: "BT-35" },
              { kind: "value", name: cbc("AdditionalStreetName"), from: "addressLine2", bt: "BT-36" },
              { kind: "value", name: cbc("CityName"), from: "city", bt: "BT-37" },
              { kind: "value", name: cbc("PostalZone"), from: "postCode", bt: "BT-38" },
              {
                kind: "element",
                name: cac("Country"),
                children: [{ kind: "value", name: cbc("IdentificationCode"), from: "countryCode", bt: "BT-40" }],
              },
            ],
          },
          {
            kind: "element",
            name: cac("PartyTaxScheme"),
            from: "vatIdentifier",
            children: [
              { kind: "value", name: cbc("CompanyID"), from: "", bt: "BT-31" },
              {
                kind: "element",
                name: cac("TaxScheme"),
                children: [{ kind: "value", name: cbc("ID"), literal: VAT_SCHEME_ID }],
              },
            ],
          },
          {
            kind: "element",
            name: cac("PartyTaxScheme"),
            from: "taxRegistrationIdentifier",
            children: [
              { kind: "value", name: cbc("CompanyID"), from: "", bt: "BT-32" },
              {
                kind: "element",
                name: cac("TaxScheme"),
                children: [{ kind: "value", name: cbc("ID"), literal: FC_SCHEME_ID }],
              },
            ],
          },
          {
            kind: "element",
            name: cac("PartyLegalEntity"),
            children: [
              { kind: "value", name: cbc("RegistrationName"), from: "name", bt: "BT-27" },
              {
                kind: "value",
                name: cbc("CompanyID"),
                from: "legalRegistrationIdentifier",
                attributes: [{ name: "schemeID", from: "legalRegistrationIdentifierScheme" }],
                bt: "BT-30",
              },
              {
                kind: "value",
                name: cbc("CompanyLegalForm"),
                from: "additionalLegalInformation",
                bt: "BT-33",
              },
            ],
          },
          {
            kind: "element",
            name: cac("Contact"),
            from: "contact",
            children: [
              { kind: "value", name: cbc("Name"), from: "name", bt: "BT-41" },
              { kind: "value", name: cbc("Telephone"), from: "telephone", bt: "BT-42" },
              { kind: "value", name: cbc("ElectronicMail"), from: "email", bt: "BT-43" },
            ],
          },
        ],
      },
    ],
  };
}

function buyerPartyNode(): PlanNode {
  return {
    kind: "element",
    name: cac("AccountingCustomerParty"),
    from: "buyer",
    children: [
      {
        kind: "element",
        name: cac("Party"),
        children: [
          {
            kind: "value",
            name: cbc("EndpointID"),
            from: "electronicAddress",
            attributes: [{ name: "schemeID", from: "electronicAddressScheme" }],
            bt: "BT-49",
          },
          {
            kind: "element",
            name: cac("PostalAddress"),
            children: [
              { kind: "value", name: cbc("StreetName"), from: "addressLine1", bt: "BT-50" },
              { kind: "value", name: cbc("AdditionalStreetName"), from: "addressLine2", bt: "BT-51" },
              { kind: "value", name: cbc("CityName"), from: "city", bt: "BT-52" },
              { kind: "value", name: cbc("PostalZone"), from: "postCode", bt: "BT-53" },
              {
                kind: "element",
                name: cac("Country"),
                children: [{ kind: "value", name: cbc("IdentificationCode"), from: "countryCode", bt: "BT-55" }],
              },
            ],
          },
          {
            kind: "element",
            name: cac("PartyTaxScheme"),
            from: "vatIdentifier",
            children: [
              { kind: "value", name: cbc("CompanyID"), from: "", bt: "BT-48" },
              {
                kind: "element",
                name: cac("TaxScheme"),
                children: [{ kind: "value", name: cbc("ID"), literal: VAT_SCHEME_ID }],
              },
            ],
          },
          {
            kind: "element",
            name: cac("PartyLegalEntity"),
            children: [
              { kind: "value", name: cbc("RegistrationName"), from: "name", bt: "BT-44" },
              {
                kind: "value",
                name: cbc("CompanyID"),
                from: "legalRegistrationIdentifier",
                attributes: [{ name: "schemeID", from: "legalRegistrationIdentifierScheme" }],
                bt: "BT-47",
              },
            ],
          },
        ],
      },
    ],
  };
}

function taxRepresentativeNode(): PlanNode {
  return {
    kind: "element",
    name: cac("TaxRepresentativeParty"),
    from: "sellerTaxRepresentative",
    children: [
      {
        kind: "element",
        name: cac("PartyName"),
        children: [{ kind: "value", name: cbc("Name"), from: "name", bt: "BT-62" }],
      },
      {
        kind: "element",
        name: cac("PostalAddress"),
        children: [
          {
            kind: "element",
            name: cac("Country"),
            children: [{ kind: "value", name: cbc("IdentificationCode"), from: "countryCode", bt: "BT-69" }],
          },
        ],
      },
      {
        kind: "element",
        name: cac("PartyTaxScheme"),
        from: "vatIdentifier",
        children: [
          { kind: "value", name: cbc("CompanyID"), from: "", bt: "BT-63" },
          {
            kind: "element",
            name: cac("TaxScheme"),
            children: [{ kind: "value", name: cbc("ID"), literal: VAT_SCHEME_ID }],
          },
        ],
      },
    ],
  };
}

function deliveryNode(): PlanNode {
  return {
    kind: "element",
    name: cac("Delivery"),
    from: "delivery",
    children: [
      {
        kind: "value",
        name: cbc("ActualDeliveryDate"),
        from: "actualDeliveryDate",
        format: "date-iso",
        bt: "BT-72",
      },
      {
        kind: "element",
        name: cac("DeliveryLocation"),
        when: "deliverToCountryCode",
        children: [
          {
            kind: "element",
            name: cac("Address"),
            children: [
              { kind: "value", name: cbc("StreetName"), from: "deliverToAddressLine1", bt: "BT-75" },
              { kind: "value", name: cbc("AdditionalStreetName"), from: "deliverToAddressLine2", bt: "BT-76" },
              { kind: "value", name: cbc("CityName"), from: "deliverToCity", bt: "BT-77" },
              { kind: "value", name: cbc("PostalZone"), from: "deliverToPostCode", bt: "BT-78" },
              {
                kind: "element",
                name: cac("Country"),
                children: [{ kind: "value", name: cbc("IdentificationCode"), from: "deliverToCountryCode", bt: "BT-80" }],
              },
            ],
          },
        ],
      },
    ],
  };
}

function lineNode(isCreditNote: boolean): PlanNode {
  // InvoiceLineType / CreditNoteLineType shared child sequence:
  // ID, (InvoicedQuantity|CreditedQuantity), LineExtensionAmount, ...,
  // AllowanceCharge, ..., Item, Price.
  return {
    kind: "repeat",
    name: cac(isCreditNote ? "CreditNoteLine" : "InvoiceLine"),
    from: "lines",
    children: [
      { kind: "value", name: cbc("ID"), from: "identifier", bt: "BT-126" },
      {
        kind: "value",
        name: cbc(isCreditNote ? "CreditedQuantity" : "InvoicedQuantity"),
        from: "quantity",
        format: "amount",
        attributes: [{ name: "unitCode", from: "unitCode" }],
        bt: "BT-129",
      },
      {
        kind: "value",
        name: cbc("LineExtensionAmount"),
        from: "netAmount",
        format: "amount",
        attributes: [currencyAttr()],
        bt: "BT-131",
      },
      lineAllowanceChargeNode(false),
      lineAllowanceChargeNode(true),
      {
        // ItemType sequence (UBL-CommonAggregateComponents-2.1.xsd):
        // Name, ..., OriginCountry, CommodityClassification, ..., ClassifiedTaxCategory.
        kind: "element",
        name: cac("Item"),
        children: [
          { kind: "value", name: cbc("Name"), from: "itemName", bt: "BT-153" },
          {
            kind: "element",
            name: cac("OriginCountry"),
            from: "originCountry",
            children: [{ kind: "value", name: cbc("IdentificationCode"), from: "", bt: "BT-159" }],
          },
          {
            kind: "element",
            name: cac("CommodityClassification"),
            from: "hsCode",
            children: [
              {
                kind: "value",
                name: cbc("ItemClassificationCode"),
                from: "",
                attributes: [{ name: "listID", literal: "HS" }],
                bt: "BT-158",
              },
            ],
          },
          {
            kind: "element",
            name: cac("ClassifiedTaxCategory"),
            from: "vat",
            children: [
              { kind: "value", name: cbc("ID"), from: "categoryCode", bt: "BT-151" },
              { kind: "value", name: cbc("Percent"), from: "rate", format: "amount", bt: "BT-152" },
              {
                kind: "element",
                name: cac("TaxScheme"),
                children: [{ kind: "value", name: cbc("ID"), literal: VAT_SCHEME_ID }],
              },
            ],
          },
        ],
      },
      {
        kind: "element",
        name: cac("Price"),
        children: [
          {
            kind: "value",
            name: cbc("PriceAmount"),
            from: "netPrice",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-146",
          },
        ],
      },
    ],
  };
}

export function buildDocumentPlan(isCreditNote: boolean): PlanNode {
  return {
    kind: "element",
    name: ubl(isCreditNote ? "CreditNote" : "Invoice"),
    children: [
      { kind: "value", name: cbc("CustomizationID"), from: "specificationIdentifier", bt: "BT-24" },
      { kind: "value", name: cbc("ProfileID"), from: "businessProcessType", bt: "BT-23" },
      { kind: "value", name: cbc("ID"), from: "number", bt: "BT-1" },
      { kind: "value", name: cbc("IssueDate"), from: "issueDate", format: "date-iso", bt: "BT-2" },
      {
        kind: "value",
        name: cbc(isCreditNote ? "CreditNoteTypeCode" : "InvoiceTypeCode"),
        from: "typeCode",
        bt: "BT-3",
      },
      { kind: "value", name: cbc("DocumentCurrencyCode"), from: "currencyCode", bt: "BT-5" },
      { kind: "value", name: cbc("BuyerReference"), from: "buyerReference", bt: "BT-10" },
      {
        kind: "element",
        name: cac("InvoicePeriod"),
        from: "invoicingPeriod",
        children: [
          { kind: "value", name: cbc("StartDate"), from: "startDate", format: "date-iso", bt: "BT-73" },
          { kind: "value", name: cbc("EndDate"), from: "endDate", format: "date-iso", bt: "BT-74" },
        ],
      },
      {
        kind: "element",
        name: cac("OrderReference"),
        when: "orderReference",
        children: [{ kind: "value", name: cbc("ID"), from: "orderReference", bt: "BT-13" }],
      },
      {
        kind: "repeat",
        name: cac("BillingReference"),
        from: "precedingInvoiceReferences",
        children: [
          {
            kind: "element",
            name: cac("InvoiceDocumentReference"),
            children: [
              { kind: "value", name: cbc("ID"), from: "invoiceNumber", bt: "BT-25" },
              { kind: "value", name: cbc("IssueDate"), from: "issueDate", format: "date-iso", bt: "BT-26" },
            ],
          },
        ],
      },
      sellerPartyNode(),
      buyerPartyNode(),
      taxRepresentativeNode(),
      deliveryNode(),
      {
        kind: "element",
        name: cac("PaymentMeans"),
        from: "paymentInstructions",
        children: [
          { kind: "value", name: cbc("PaymentMeansCode"), from: "meansTypeCode", bt: "BT-81" },
          {
            kind: "element",
            name: cac("PayeeFinancialAccount"),
            from: "accountIdentifier",
            children: [{ kind: "value", name: cbc("ID"), from: "", bt: "BT-84" }],
          },
        ],
      },
      allowanceChargeNode(false),
      allowanceChargeNode(true),
      {
        kind: "element",
        name: cac("TaxTotal"),
        children: [
          {
            kind: "value",
            name: cbc("TaxAmount"),
            from: "totals.totalVatAmount",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-110",
          },
          {
            kind: "repeat",
            name: cac("TaxSubtotal"),
            from: "vatBreakdown",
            children: [
              {
                kind: "value",
                name: cbc("TaxableAmount"),
                from: "taxableAmount",
                format: "amount",
                attributes: [currencyAttr()],
                bt: "BT-116",
              },
              {
                kind: "value",
                name: cbc("TaxAmount"),
                from: "taxAmount",
                format: "amount",
                attributes: [currencyAttr()],
                bt: "BT-117",
              },
              {
                kind: "element",
                name: cac("TaxCategory"),
                children: [
                  { kind: "value", name: cbc("ID"), from: "categoryCode", bt: "BT-118" },
                  { kind: "value", name: cbc("Percent"), from: "rate", format: "amount", bt: "BT-119" },
                  {
                    kind: "value",
                    name: cbc("TaxExemptionReasonCode"),
                    from: "exemptionReasonCode",
                    bt: "BT-121",
                  },
                  {
                    kind: "value",
                    name: cbc("TaxExemptionReason"),
                    from: "exemptionReasonText",
                    bt: "BT-120",
                  },
                  {
                    kind: "element",
                    name: cac("TaxScheme"),
                    children: [{ kind: "value", name: cbc("ID"), literal: VAT_SCHEME_ID }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        kind: "element",
        name: cac("LegalMonetaryTotal"),
        children: [
          {
            kind: "value",
            name: cbc("LineExtensionAmount"),
            from: "totals.sumOfLineNetAmounts",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-106",
          },
          {
            kind: "value",
            name: cbc("TaxExclusiveAmount"),
            from: "totals.totalAmountWithoutVat",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-109",
          },
          {
            kind: "value",
            name: cbc("TaxInclusiveAmount"),
            from: "totals.totalAmountWithVat",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-112",
          },
          {
            kind: "value",
            name: cbc("AllowanceTotalAmount"),
            from: "totals.sumOfAllowances",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-107",
          },
          {
            kind: "value",
            name: cbc("ChargeTotalAmount"),
            from: "totals.sumOfCharges",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-108",
          },
          {
            kind: "value",
            name: cbc("PrepaidAmount"),
            from: "totals.paidAmount",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-113",
          },
          {
            kind: "value",
            name: cbc("PayableRoundingAmount"),
            from: "totals.roundingAmount",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-114",
          },
          {
            kind: "value",
            name: cbc("PayableAmount"),
            from: "totals.amountDueForPayment",
            format: "amount",
            attributes: [currencyAttr()],
            bt: "BT-115",
          },
        ],
      },
      lineNode(isCreditNote),
    ],
  };
}
