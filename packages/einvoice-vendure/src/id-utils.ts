import type { ID } from "@vendure/common/lib/shared-types";
import type { ConfigService } from "@vendure/core";

/** Normalizes any Vendure `ID` (numeric or string) to a canonical stringified DB ID. */
export function toDbIdString(id: ID): string {
  return String(id);
}

/**
 * Decodes an API-encoded entity ID (such as `"T_1"` under `TestingEntityIdStrategy`) into its
 * underlying database ID string, while safely passing through already-decoded IDs.
 */
export function decodeEntityId(configService: ConfigService, id: ID): string {
  const strategy = configService.entityOptions.entityIdStrategy ?? configService.entityIdStrategy;
  const decoded = strategy.decodeId(String(id));
  return String(decoded);
}

/** Encodes a raw database ID for external API / URL usage according to the active `EntityIdStrategy`. */
export function encodeEntityId(configService: ConfigService, id: ID): string {
  const strategy = configService.entityOptions.entityIdStrategy ?? configService.entityIdStrategy;
  const primaryKey = strategy.primaryKeyType === "increment" ? Number(id) : String(id);
  return strategy.encodeId(primaryKey);
}
