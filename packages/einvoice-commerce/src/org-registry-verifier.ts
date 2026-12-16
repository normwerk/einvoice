/**
 * T-067: Non-EU organisation-registry verification interface (e.g. Brønnøysundregistrene for Norway)
 * and pure mock implementations for tests. Zero I/O in this package (ADR-001).
 */
import type { CountryCode, IsoDate } from "@normwerk/einvoice-model";

export interface OrgRegistryEvidence {
  readonly orgNumber: string;
  readonly countryCode: CountryCode;
  readonly status: "valid" | "invalid" | "unavailable";
  readonly vatRegistered?: boolean | undefined;
  readonly checkedAt: IsoDate;
  readonly entityName?: string | undefined;
}

export interface OrgRegistryVerifier {
  verify(orgNumber: string, countryCode: CountryCode, now: Date): Promise<OrgRegistryEvidence>;
}

/** Always returns the same status for every organisation number — for tests that only care about one outcome. */
export class StaticOrgRegistryVerifier implements OrgRegistryVerifier {
  constructor(
    private readonly status: OrgRegistryEvidence["status"],
    private readonly options?: {
      readonly vatRegistered?: boolean | undefined;
      readonly entityName?: string | undefined;
    },
  ) {}

  async verify(
    orgNumber: string,
    countryCode: CountryCode,
    now: Date,
  ): Promise<OrgRegistryEvidence> {
    return {
      orgNumber,
      countryCode,
      status: this.status,
      vatRegistered: this.status === "valid" ? this.options?.vatRegistered : undefined,
      checkedAt: now.toISOString().slice(0, 10),
      entityName: this.status === "valid" ? this.options?.entityName : undefined,
    };
  }
}

/** Per-organisation-number scripted responses. Throws loudly for an unscripted lookup. */
export class MapOrgRegistryVerifier implements OrgRegistryVerifier {
  constructor(
    private readonly responses: ReadonlyMap<
      string,
      | OrgRegistryEvidence["status"]
      | Omit<OrgRegistryEvidence, "orgNumber" | "countryCode" | "checkedAt">
    >,
  ) {}

  async verify(
    orgNumber: string,
    countryCode: CountryCode,
    now: Date,
  ): Promise<OrgRegistryEvidence> {
    const entry =
      this.responses.get(`${countryCode}:${orgNumber}`) ?? this.responses.get(orgNumber);
    if (entry === undefined) {
      throw new Error(
        `MapOrgRegistryVerifier: no scripted response for "${countryCode}:${orgNumber}"`,
      );
    }
    const checkedAt = now.toISOString().slice(0, 10);
    if (typeof entry === "string") {
      return { orgNumber, countryCode, status: entry, checkedAt };
    }
    return {
      orgNumber,
      countryCode,
      status: entry.status,
      vatRegistered: entry.vatRegistered,
      checkedAt,
      entityName: entry.entityName,
    };
  }
}
