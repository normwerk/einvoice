import { describe, expect, it } from "vitest";
import {
  validateDkCvr,
  validateDkVatId,
  validateGln,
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
});
