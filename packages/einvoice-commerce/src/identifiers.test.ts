import { describe, expect, it } from "vitest";
import {
  validateBeEnterpriseNumber,
  validateBeVatId,
  validateDkCvr,
  validateDkVatId,
  validateGln,
  validateNlKvk,
  validateNlOin,
  validateNlVatId,
  validateNoOrgNumber,
  validateNoVatId,
  validateSeOrgNumber,
  validateSeVatId,
} from "./identifiers.js";

describe("Nordic & GS1 identifiers (T-068)", () => {
  it("validates Norwegian orgnr (Mod-11, remainder 1 invalid) and MVA VAT-ID", () => {
    expect(validateNoOrgNumber("987654325")).toBe(true);
    expect(validateNoOrgNumber("974760673")).toBe(true);
    expect(validateNoOrgNumber("987 654 325")).toBe(true);
    expect(validateNoOrgNumber("987654321")).toBe(false);
    // 10000000? -> 1*3 = 3; 00000001 -> 1*2 = 2; 00000015 -> 1*3 = 3;
    // Check remainder === 1: e.g. 00000030 -> 3*2 = 6; 0000004 -> 4*2 = 8; 0000006 -> 6*2 = 12 (mod 11 = 1!)
    expect(validateNoOrgNumber("000000600")).toBe(false);
    expect(validateNoOrgNumber("12345678")).toBe(false);

    expect(validateNoVatId("NO987654325MVA")).toBe(true);
    expect(validateNoVatId("no 987 654 325 mva")).toBe(true);
    expect(validateNoVatId("NO987654321MVA")).toBe(false);
    expect(validateNoVatId("NO987654325")).toBe(false);
  });

  it("validates Danish CVR (Mod-11) and VAT-ID", () => {
    expect(validateDkCvr("12345674")).toBe(true);
    expect(validateDkCvr("10000009")).toBe(true);
    expect(validateDkCvr("12345678")).toBe(false);
    expect(validateDkCvr("01234567")).toBe(false);
    expect(validateDkCvr("1234567")).toBe(false);

    expect(validateDkVatId("DK12345674")).toBe(true);
    expect(validateDkVatId("dk 1234 5674")).toBe(true);
    expect(validateDkVatId("DK12345678")).toBe(false);
  });

  it("validates GS1 GLN (13 digits, Mod-10)", () => {
    expect(validateGln("4000000000006")).toBe(true);
    expect(validateGln("4000000000013")).toBe(true);
    expect(validateGln("5790000000014")).toBe(false);
    // 5*1 + 7*3 + 9*1 + 0 + ... + 1*3 = 5+21+9+3 = 38 -> check (10-8)%10 = 2
    expect(validateGln("5790000000012")).toBe(true);
    expect(validateGln("123456789012")).toBe(false);
  });

  it("validates Swedish orgnr (Luhn Mod-10) and VAT-ID", () => {
    expect(validateSeOrgNumber("556000-0001")).toBe(true);
    expect(validateSeOrgNumber("5560000001")).toBe(true);
    expect(validateSeOrgNumber("556000-0002")).toBe(false);
    expect(validateSeOrgNumber("556000-000")).toBe(false);

    expect(validateSeVatId("SE556000000101")).toBe(true);
    expect(validateSeVatId("se 556000-0001 01")).toBe(true);
    expect(validateSeVatId("SE556000000201")).toBe(false);
    expect(validateSeVatId("SE556000000102")).toBe(false);
  });

  it("validates Belgian KBO/BCE enterprise number (Mod-97) and VAT-ID", () => {
    expect(validateBeEnterpriseNumber("0200065765")).toBe(true);
    expect(validateBeEnterpriseNumber("0200.065.765")).toBe(true);
    expect(validateBeEnterpriseNumber("1234567894")).toBe(true);
    expect(validateBeEnterpriseNumber("0200065764")).toBe(false);
    expect(validateBeEnterpriseNumber("2200065765")).toBe(false);
    expect(validateBeEnterpriseNumber("020006576")).toBe(false);

    expect(validateBeVatId("BE0200065765")).toBe(true);
    expect(validateBeVatId("be 0200.065.765")).toBe(true);
    expect(validateBeVatId("BE1234567894")).toBe(true);
    expect(validateBeVatId("BE0200065764")).toBe(false);
    expect(validateBeVatId("NL0200065765")).toBe(false);
  });

  it("validates Dutch KvK, OIN, and VAT-ID (11-proef and Mod 97-10 btw-id)", () => {
    expect(validateNlKvk("12345678")).toBe(true);
    expect(validateNlKvk("1234 5678")).toBe(true);
    expect(validateNlKvk("1234567")).toBe(false);
    expect(validateNlKvk("1234567A")).toBe(false);

    expect(validateNlOin("00000001000000000001")).toBe(true);
    expect(validateNlOin("0000000100000000001")).toBe(false);

    // 11-proef (corporate/RSIN)
    expect(validateNlVatId("NL123456782B01")).toBe(true);
    expect(validateNlVatId("nl 123456782 b01")).toBe(true);
    expect(validateNlVatId("NL800000006B01")).toBe(true);
    // Mod 97-10 (post-2020 sole-proprietor btw-id, fails 11-proef)
    expect(validateNlVatId("NL000099998B57")).toBe(true);
    expect(validateNlVatId("NL000000001B64")).toBe(true);
    expect(validateNlVatId("NL123456789B13")).toBe(true);
    // Invalid check digits / suffix B00
    expect(validateNlVatId("NL123456782B00")).toBe(false);
    expect(validateNlVatId("NL123456783B01")).toBe(false);
    expect(validateNlVatId("NL000099998B58")).toBe(false);
  });
});
