#!/usr/bin/env node
/**
 * T-116: the support matrix, generated from packages/einvoice-commerce/src/supported-jurisdictions.ts — the
 * constants the tax rules, the profile selection and the plugin's startup check read — so that no page claims
 * more than the code accepts. Writes docs/supported-countries.md and the table between the
 * `supported-countries` markers in README.md and in the plugin's README (the one npm shows), and fails when
 * the npm descriptions of einvoice-commerce and einvoice-medusa no longer name the buyers the constants allow.
 *
 * Country names and the clearance platforms' names are kept here, not in the package: a code the constants
 * gain without a name here stops this script, so the page is never generated with a bare code.
 *
 * Requires: `pnpm --filter @normwerk/einvoice-commerce build`. Deterministic: same constants in, same files out.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import {
  BENELUX_SUPPORTED_SINCE,
  CLEARANCE_MODEL_COUNTRIES,
  EEA_NON_EU_COUNTRIES,
  NON_EEA_ACCEPTED_COUNTRIES,
  NORDICS_SUPPORTED_SINCE,
  SPECIAL_VAT_TERRITORY_RULES,
  SUPPORTED_SELLER_COUNTRIES,
  SUPPORTED_SINCE,
} from "../../../packages/einvoice-commerce/dist/supported-jurisdictions.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE_PATH = resolve(REPO_ROOT, "docs/supported-countries.md");
/** The repository's README and the plugin's — the one npm shows on the package page. */
const README_PATHS = ["README.md", "packages/einvoice-medusa/README.md"];
const START = "<!-- supported-countries:start -->";
const END = "<!-- supported-countries:end -->";

const COUNTRY_NAMES = {
  BE: "Belgium",
  DE: "Germany",
  DK: "Denmark",
  CH: "Switzerland",
  GB: "the UK",
  IS: "Iceland",
  IT: "Italy",
  LI: "Liechtenstein",
  NL: "the Netherlands",
  NO: "Norway",
  PL: "Poland",
  SE: "Sweden",
};
const CLEARANCE_PLATFORMS = { IT: "SDI", PL: "KSeF" };

function countryName(code) {
  const name = COUNTRY_NAMES[code];
  if (name === undefined) throw new Error(`No name for country ${code}: add it to COUNTRY_NAMES.`);
  return name;
}

function flag(code) {
  return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

/** "a", "a and b", "a, b and c" — or with "or". */
function list(items, conjunction = "and") {
  return items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} ${conjunction} ${items.at(-1)}`;
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

for (const code of SUPPORTED_SELLER_COUNTRIES) {
  if (COUNTRY_NAMES[code] === undefined) {
    throw new Error(`No name for seller country ${code}: add it to COUNTRY_NAMES.`);
  }
}
for (const code of CLEARANCE_MODEL_COUNTRIES) {
  if (CLEARANCE_PLATFORMS[code] === undefined) {
    throw new Error(`No clearance platform named for ${code}: add it to CLEARANCE_PLATFORMS.`);
  }
}

const seller = `${flag("DE")} ${countryName("DE")}`;
const peppolSellers = SUPPORTED_SELLER_COUNTRIES.filter((c) => c !== "DE");
const SINCE_BY_SELLER = {
  NO: NORDICS_SUPPORTED_SINCE,
  DK: NORDICS_SUPPORTED_SINCE,
  SE: NORDICS_SUPPORTED_SINCE,
  BE: BENELUX_SUPPORTED_SINCE,
  NL: BENELUX_SUPPORTED_SINCE,
};
const clearance = [...CLEARANCE_MODEL_COUNTRIES].sort();
const clearanceNames = list(clearance.map(countryName));
const eea = [...EEA_NON_EU_COUNTRIES].sort().map(countryName);
const beyond = [...NON_EEA_ACCEPTED_COUNTRIES].sort();
const beyondNames = list(beyond.map(countryName));
const hybrid = "ZUGFeRD / Factur-X, `EN 16931` profile";
const peppol = "Peppol BIS Billing 3.0 (`PEPPOL_BIS`, UBL 2.1)";
const delivery = "File: XML, or PDF/A-3b";

const rows = [
  [
    seller,
    `${flag("DE")} Business or consumer in Germany`,
    `${hybrid} — or XRechnung 3.0, if you prefer it`,
    delivery,
    SUPPORTED_SINCE,
  ],
  [
    seller,
    `${flag("DE")} Public-sector buyer in Germany, with a Leitweg-ID`,
    "XRechnung 3.0",
    delivery,
    SUPPORTED_SINCE,
  ],
  [
    seller,
    `${flag("EU")} Any other EU member state, except ${clearanceNames}; ${list(eea)} (EEA)`,
    `${hybrid} (or Peppol BIS for NO/DK/SE/BE/NL)`,
    delivery,
    SUPPORTED_SINCE,
  ],
  [
    seller,
    `${beyond.map(flag).join(" ")} ${capitalize(beyondNames)}`,
    hybrid,
    delivery,
    SUPPORTED_SINCE,
  ],
  ...peppolSellers.map((code) => [
    `${flag(code)} ${capitalize(countryName(code))}`,
    `${flag("EU")} Domestic, EU/EEA (except ${clearanceNames}), ${capitalize(beyondNames)}`,
    peppol,
    "UBL 2.1 XML (`@normwerk/einvoice-commerce` + `@normwerk/einvoice-ubl`)",
    SINCE_BY_SELLER[code] ?? BENELUX_SUPPORTED_SINCE,
  ]),
];

const matrix = [
  "| Seller — tax rules | Buyer | Document | Delivery | Since |",
  "| --- | --- | --- | --- | --- |",
  ...rows.map(
    ([s, buyer, document, deliv, since]) =>
      `| ${s} | ${buyer} | ${document} | ${deliv} | ${since} |`,
  ),
].join("\n");

const sellerList = list(SUPPORTED_SELLER_COUNTRIES.map(countryName));
const notSupported =
  `**Not supported:** ${clearance.map((code) => `${flag(code)} ${countryName(code)} (${CLEARANCE_PLATFORMS[code]})`).join(", ")} —\n` +
  "clearance platforms with an XML of their own, which no EN 16931 document can serve; out of scope. A buyer\n" +
  `anywhere else, and a seller outside ${sellerList}, are refused too.`;

/** The buyers in one line — the npm descriptions carry it. */
const buyersLine = `Buyers in Germany (B2B, B2C, public sector), the EU/EEA except ${clearanceNames}, ${beyondNames}.`;

/** One row per territory, with every country code that names it (Northern Ireland: GB and XI). */
const territoryCodes = new Map();
for (const rule of SPECIAL_VAT_TERRITORY_RULES) {
  territoryCodes.set(rule.territory, [...(territoryCodes.get(rule.territory) ?? []), rule.country]);
}
const territories = [...territoryCodes].map(
  ([territory, codes]) =>
    `| ${codes.join(", ")} | ${capitalize(territory.name)} | ${territory.status} |`,
);
const goodsOnly = [...territoryCodes.keys()]
  .filter((territory) => territory.goodsOnly)
  .map((territory) => capitalize(territory.name));
const goodsOnlyNote =
  goodsOnly.length === 0
    ? ""
    : `\n${list(goodsOnly)} ${goodsOnly.length === 1 ? "is" : "are"} refused for goods only; a service there is taxed as in the\ncountry its code names.`;

const generatedNote =
  "<!-- Generated by tools/codegen/commerce/generate-supported-countries.mjs from " +
  "packages/einvoice-commerce/src/supported-jurisdictions.ts. Edit those, then run `pnpm codegen`. -->";

const page = `# Supported countries

Back to [\`docs/README.md\`](README.md).

${generatedNote}

What this release supports. The page is generated from the constants the tax rules and the plugin's startup
check read, so it cannot claim more than the code accepts.

## Seller and buyers

\`@normwerk/einvoice-commerce\`, \`@normwerk/einvoice-medusa\`, and \`@normwerk/einvoice-vendure\` support sellers established in ${sellerList}. A seller established elsewhere is refused (\`UNSUPPORTED_SELLER_COUNTRY\`).

${matrix}

${notSupported}

A buyer in ${list(clearance.map(countryName), "or")} is refused as \`UNSUPPORTED_BUYER_COUNTRY_CLEARANCE\`, any other unsupported buyer as
\`UNSUPPORTED_BUYER_COUNTRY\`.

Which document a buyer receives, and why: [\`tax-semantics.md\`](tax-semantics.md) (DE),
[\`tax-semantics-no.md\`](tax-semantics-no.md) (NO), [\`tax-semantics-dk.md\`](tax-semantics-dk.md) (DK),
[\`tax-semantics-se.md\`](tax-semantics-se.md) (SE), [\`tax-semantics-be.md\`](tax-semantics-be.md) (BE),
[\`tax-semantics-nl.md\`](tax-semantics-nl.md) (NL).

## Territories with a VAT treatment of their own

These addresses carry an ordinary country code, but the territory's VAT treatment is not that country's. They
are recognised by postcode and refused (\`SPECIAL_VAT_TERRITORY\`) rather than invoiced with the wrong
category.${goodsOnlyNote}

| Country code | Territory | Why |
| --- | --- | --- |
${territories.join("\n")}

## Delivery

Every document is stored privately with the order as XML (CII or UBL 2.1) — or as a PDF/A-3b with the CII XML
embedded when a PDF is configured — and downloaded from the store admin or by the customer through the Store/Shop
API. Opt-in Peppol Access Point delivery is available via \`@normwerk/einvoice-delivery-peppol\` (disabled by default).

What comes next, country by country: the [country roadmap](../README.md#country-roadmap).
`;

const readmeBlock = `${START}\n${generatedNote}\n\n${matrix}\n\n${notSupported}\n${END}`;

async function formatted(path, text) {
  const config = await resolveConfig(path);
  return format(text, { ...config, filepath: path });
}

writeFileSync(PAGE_PATH, await formatted(PAGE_PATH, page));

for (const readmePath of README_PATHS) {
  const path = resolve(REPO_ROOT, readmePath);
  const readme = readFileSync(path, "utf8");
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`${readmePath} has no ${START} … ${END} block to write the matrix into.`);
  }
  const next = readme.slice(0, start) + readmeBlock + readme.slice(end + END.length);
  writeFileSync(path, await formatted(path, next));
}

for (const pkg of ["einvoice-commerce", "einvoice-medusa"]) {
  const { description } = JSON.parse(
    readFileSync(resolve(REPO_ROOT, `packages/${pkg}/package.json`), "utf8"),
  );
  if (!description.includes(buyersLine)) {
    throw new Error(`packages/${pkg}/package.json: the description must include "${buyersLine}"`);
  }
}

console.log(
  `Wrote docs/supported-countries.md and the matrix in both READMEs: ${rows.length} buyer rows, ` +
    `${territories.length} territories; npm descriptions name the same buyers`,
);
