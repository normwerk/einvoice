import { describe, expect, it } from "vitest";
import {
  MapOrgRegistryVerifier,
  StaticOrgRegistryVerifier,
  type OrgRegistryEvidence,
} from "./org-registry-verifier.js";

describe("OrgRegistryVerifier mocks (T-067)", () => {
  const now = new Date("2026-10-01T12:00:00Z");

  it("StaticOrgRegistryVerifier returns consistent valid/invalid/unavailable evidence", async () => {
    const valid = new StaticOrgRegistryVerifier("valid", {
      vatRegistered: true,
      entityName: "Eksempel AS",
    });
    await expect(valid.verify("987654325", "NO", now)).resolves.toEqual({
      orgNumber: "987654325",
      countryCode: "NO",
      status: "valid",
      vatRegistered: true,
      checkedAt: "2026-10-01",
      entityName: "Eksempel AS",
    });

    const unavailable = new StaticOrgRegistryVerifier("unavailable", {
      vatRegistered: true,
      entityName: "Ignored",
    });
    await expect(unavailable.verify("987654325", "NO", now)).resolves.toEqual({
      orgNumber: "987654325",
      countryCode: "NO",
      status: "unavailable",
      vatRegistered: undefined,
      checkedAt: "2026-10-01",
      entityName: undefined,
    });
  });

  it("MapOrgRegistryVerifier resolves scripted entries and throws for unscripted numbers", async () => {
    const verifier = new MapOrgRegistryVerifier(
      new Map<
        string,
        | OrgRegistryEvidence["status"]
        | Omit<OrgRegistryEvidence, "orgNumber" | "countryCode" | "checkedAt">
      >([
        ["NO:987654325", { status: "valid", vatRegistered: true, entityName: "Eksempel AS" }],
        ["12345674", "invalid"],
      ]),
    );
    await expect(verifier.verify("987654325", "NO", now)).resolves.toMatchObject({
      orgNumber: "987654325",
      countryCode: "NO",
      status: "valid",
      vatRegistered: true,
      entityName: "Eksempel AS",
      checkedAt: "2026-10-01",
    });
    await expect(verifier.verify("12345674", "DK", now)).resolves.toEqual({
      orgNumber: "12345674",
      countryCode: "DK",
      status: "invalid",
      checkedAt: "2026-10-01",
    });
    await expect(verifier.verify("000000000", "NO", now)).rejects.toThrow(
      'no scripted response for "NO:000000000"',
    );
  });
});
