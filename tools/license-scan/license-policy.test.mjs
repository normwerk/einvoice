import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACKNOWLEDGED_HOST_PLATFORM_DEV_DEPENDENCIES,
  DEV_ALLOWED_LICENSES,
  KNOWN_DEV_LICENSE_OVERRIDES,
  RUNTIME_ALLOWED_LICENSES,
  isLicenseAllowed,
  normalizeLicenseField,
} from "./license-policy.mjs";

test("normalizeLicenseField: plain SPDX string", () => {
  assert.deepEqual(normalizeLicenseField({ license: "MIT" }), {
    identifiers: ["MIT"],
    requiresAll: false,
  });
});

test("normalizeLicenseField: parenthesized OR expression", () => {
  // type-fest's own real license field, seen in this workspace's own tree.
  assert.deepEqual(normalizeLicenseField({ license: "(MIT OR CC0-1.0)" }), {
    identifiers: ["MIT", "CC0-1.0"],
    requiresAll: false,
  });
});

test("normalizeLicenseField: parenthesized AND expression", () => {
  // pako's own real license field, seen in this workspace's own tree.
  assert.deepEqual(normalizeLicenseField({ license: "(MIT AND Zlib)" }), {
    identifiers: ["MIT", "Zlib"],
    requiresAll: true,
  });
});

test("normalizeLicenseField: legacy single-object form", () => {
  assert.deepEqual(normalizeLicenseField({ license: { type: "MIT", url: "https://x" } }), {
    identifiers: ["MIT"],
    requiresAll: false,
  });
});

test("normalizeLicenseField: legacy licenses array form (pre-SPDX npm convention)", () => {
  assert.deepEqual(normalizeLicenseField({ licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] }), {
    identifiers: ["MIT", "Apache-2.0"],
    requiresAll: false,
  });
});

test("normalizeLicenseField: missing license field entirely", () => {
  assert.deepEqual(normalizeLicenseField({}), { identifiers: ["UNKNOWN"], requiresAll: false });
});

test("normalizeLicenseField: unrecognized shape (neither string, object with type, nor array) falls back to UNKNOWN", () => {
  assert.deepEqual(normalizeLicenseField({ license: 42 }), {
    identifiers: ["UNKNOWN"],
    requiresAll: false,
  });
});

test("isLicenseAllowed: OR expression passes if any identifier is allowed", () => {
  const normalized = normalizeLicenseField({ license: "(MIT OR CC0-1.0)" });
  // CC0-1.0 alone is not in the strict runtime set, but MIT is present as an alternative.
  assert.equal(isLicenseAllowed(normalized, RUNTIME_ALLOWED_LICENSES), true);
});

test("isLicenseAllowed: AND expression with an allowed pair passes (pako's own real license)", () => {
  // Zlib is deliberately in RUNTIME_ALLOWED_LICENSES (license-policy.mjs's own doc comment: a real,
  // unavoidable transitive dependency of pdf-lib -> einvoice-pdfa, provably non-copyleft) — this is the
  // exact real license string pako itself declares.
  const normalized = normalizeLicenseField({ license: "(MIT AND Zlib)" });
  assert.equal(isLicenseAllowed(normalized, RUNTIME_ALLOWED_LICENSES), true);
  assert.equal(isLicenseAllowed(normalized, DEV_ALLOWED_LICENSES), true);
});

test("isLicenseAllowed: AND expression needs every identifier allowed", () => {
  const normalized = normalizeLicenseField({ license: "(MIT AND GPL-3.0-only)" });
  assert.equal(isLicenseAllowed(normalized, RUNTIME_ALLOWED_LICENSES), false);
  assert.equal(isLicenseAllowed(normalized, DEV_ALLOWED_LICENSES), false);
});

test("isLicenseAllowed: UNKNOWN is never allowed, runtime or dev", () => {
  const normalized = normalizeLicenseField({});
  assert.equal(isLicenseAllowed(normalized, RUNTIME_ALLOWED_LICENSES), false);
  assert.equal(isLicenseAllowed(normalized, DEV_ALLOWED_LICENSES), false);
});

test("RUNTIME_ALLOWED_LICENSES rejects a real copyleft license (GPL-3.0-only)", () => {
  const normalized = normalizeLicenseField({ license: "GPL-3.0-only" });
  assert.equal(isLicenseAllowed(normalized, RUNTIME_ALLOWED_LICENSES), false);
  assert.equal(isLicenseAllowed(normalized, DEV_ALLOWED_LICENSES), false);
});

test("DEV_ALLOWED_LICENSES permits plan-v0.1's own two named exceptions (WTFPL, EUPL-1.2)", () => {
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "WTFPL" }), DEV_ALLOWED_LICENSES),
    true,
  );
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "EUPL-1.2" }), DEV_ALLOWED_LICENSES),
    true,
  );
  // Neither is allowed in a runtime dependency — the plan's own "только dev" ("dev only").
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "WTFPL" }), RUNTIME_ALLOWED_LICENSES),
    false,
  );
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "EUPL-1.2" }), RUNTIME_ALLOWED_LICENSES),
    false,
  );
});

test("DEV_ALLOWED_LICENSES permits MPL-2.0 while RUNTIME_ALLOWED_LICENSES rejects it", () => {
  const normalized = normalizeLicenseField({ license: "MPL-2.0" });
  assert.equal(isLicenseAllowed(normalized, DEV_ALLOWED_LICENSES), true);
  assert.equal(isLicenseAllowed(normalized, RUNTIME_ALLOWED_LICENSES), false);
});

test("normalizeLicenseField: unparenthesized AND and OR expressions", () => {
  // victory-vendor's own license field ("MIT AND ISC") lacks outer parentheses.
  assert.deepEqual(normalizeLicenseField({ license: "MIT AND ISC" }), {
    identifiers: ["MIT", "ISC"],
    requiresAll: true,
  });
  assert.deepEqual(normalizeLicenseField({ license: "MIT OR Apache-2.0" }), {
    identifiers: ["MIT", "Apache-2.0"],
    requiresAll: false,
  });
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "MIT AND ISC" }), DEV_ALLOWED_LICENSES),
    true,
  );
  assert.equal(
    isLicenseAllowed(
      normalizeLicenseField({ license: "MIT AND GPL-3.0-or-later" }),
      DEV_ALLOWED_LICENSES,
    ),
    false,
  );
});

test("DEV_ALLOWED_LICENSES permits Unlicense and OFL-1.1 dev-only while keeping GPL-3.0-or-later disallowed", () => {
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "Unlicense" }), DEV_ALLOWED_LICENSES),
    true,
  );
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "OFL-1.1" }), DEV_ALLOWED_LICENSES),
    true,
  );
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "Unlicense" }), RUNTIME_ALLOWED_LICENSES),
    false,
  );
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "OFL-1.1" }), RUNTIME_ALLOWED_LICENSES),
    false,
  );
  assert.equal(
    isLicenseAllowed(normalizeLicenseField({ license: "GPL-3.0-or-later" }), DEV_ALLOWED_LICENSES),
    false,
  );
  assert.equal(
    isLicenseAllowed(
      normalizeLicenseField({ license: "GPL-3.0-or-later" }),
      RUNTIME_ALLOWED_LICENSES,
    ),
    false,
  );
});

test("ACKNOWLEDGED_HOST_PLATFORM_DEV_DEPENDENCIES and cli-table MIT override are scoped to Vendure 3.x host packages", () => {
  assert.deepEqual(
    [...ACKNOWLEDGED_HOST_PLATFORM_DEV_DEPENDENCIES].sort(),
    [
      "@vendure-io/design-tokens",
      "@vendure-io/ui",
      "@vendure/common",
      "@vendure/core",
      "@vendure/dashboard",
      "@vendure/testing",
    ].sort(),
  );
  assert.equal(KNOWN_DEV_LICENSE_OVERRIDES.get("cli-table"), "MIT");
});
