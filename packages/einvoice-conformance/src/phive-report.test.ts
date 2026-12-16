import { describe, expect, it } from "vitest";
import { detectXmlValidator, parsePhiveReport } from "./phive-report";

describe("parsePhiveReport", () => {
  it("parses valid phive JSON output even when preceded by SLF4J stderr/log noise", () => {
    const raw = `SLF4J(W): No SLF4J providers were found.
{
  "results": [
    {
      "file": "/data/inv.xml",
      "vesid": "eu.peppol.bis3:invoice:2026.5",
      "valid": true,
      "errors": [],
      "warnings": [
        {
          "id": "PEPPOL-WARN-1",
          "level": "warn",
          "text": "Advisory note"
        }
      ]
    }
  ]
}`;
    const report = parsePhiveReport(raw);
    expect(report.results).toHaveLength(1);
    expect(report.results[0]).toEqual({
      file: "/data/inv.xml",
      vesid: "eu.peppol.bis3:invoice:2026.5",
      valid: true,
      errors: [],
      warnings: [
        {
          id: "PEPPOL-WARN-1",
          level: "warn",
          location: null,
          text: "Advisory note",
        },
      ],
    });
  });

  it("parses failed phive JSON output with rule errors", () => {
    const raw = JSON.stringify({
      results: [
        {
          file: "/data/bad.xml",
          vesid: "eu.peppol.bis3:creditnote:2026.5",
          valid: false,
          errors: [
            {
              id: "PEPPOL-EN16931-R004",
              level: "fatal_error",
              location: "/data/bad.xml",
              text: "Bad CustomizationID",
            },
          ],
          warnings: [],
        },
      ],
    });
    const report = parsePhiveReport(raw);
    expect(report.results[0]?.valid).toBe(false);
    expect(report.results[0]?.errors[0]?.id).toBe("PEPPOL-EN16931-R004");
    expect(report.results[0]?.errors[0]?.location).toBe("/data/bad.xml");
  });

  it("throws when phive output contains no JSON object or lacks results", () => {
    expect(() => parsePhiveReport("no json here")).toThrow("phive produced no JSON report");
    expect(() => parsePhiveReport("{}")).toThrow("missing 'results' array");
  });
});

describe("detectXmlValidator", () => {
  it("detects phive for Peppol BIS Billing 3.0 UBL documents", () => {
    const peppolXml =
      "<Invoice><cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID></Invoice>";
    expect(detectXmlValidator(peppolXml)).toBe("phive");
  });

  it("detects kosit for XRechnung and CII documents", () => {
    const xrXml =
      "<Invoice><cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID></Invoice>";
    const ciiXml = "<rsm:CrossIndustryInvoice><ram:ID>RE-1</ram:ID></rsm:CrossIndustryInvoice>";
    expect(detectXmlValidator(xrXml)).toBe("kosit");
    expect(detectXmlValidator(ciiXml)).toBe("kosit");
  });
});
