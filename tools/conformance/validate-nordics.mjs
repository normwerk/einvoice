#!/usr/bin/env node
/**
 * L1+L2 Nordic conformance gate (T-055): builds every fixture under
 * `packages/einvoice-commerce/fixtures-nordics/` via `buildInvoice()`,
 * serializes to UBL 2.1 with `serializeUbl(..., { profile: "peppol-bis-3.0" })`,
 * verifies deterministic output across two runs, and validates all documents
 * against Helger `phive` (Peppol BIS Billing 3.0) with 0 fatal errors.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = resolve(REPO_ROOT, "packages/einvoice-commerce/fixtures-nordics");
const MEDUSA_SRC = resolve(REPO_ROOT, "packages/einvoice-medusa/src");
const PHIVE_IMAGE = "einvoice-conformance-phive:local";

function listFixtureIds() {
  return readdirSync(FIXTURES_DIR)
    .filter((name) => existsSync(resolve(FIXTURES_DIR, name, "input.json")))
    .sort();
}

function runPhiveBatch(xmlDir, ids, parsePhiveReport) {
  let stdout = "";
  try {
    stdout = execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "-v",
        `${xmlDir}:/data:ro`,
        PHIVE_IMAGE,
        ...ids.map((id) => `/data/${id}.xml`),
      ],
      { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (error) {
    stdout = typeof error?.stdout === "string" ? error.stdout : "";
    if (!stdout.includes("{")) {
      throw error;
    }
  }
  const report = parsePhiveReport(stdout);
  const byFile = new Map(report.results.map((r) => [r.file, r]));
  return ids.map((id) => {
    const entry = byFile.get(`/data/${id}.xml`);
    if (!entry) {
      return { id, valid: false, detail: "phive returned no result" };
    }
    return {
      id,
      valid: entry.valid,
      errors: entry.errors,
      warnings: entry.warnings,
    };
  });
}

async function main() {
  const { buildInvoice } = await import(
    resolve(REPO_ROOT, "packages/einvoice-commerce/dist/index.js")
  );
  const { serializeUbl } = await import(resolve(REPO_ROOT, "packages/einvoice-ubl/dist/index.js"));
  const { parsePhiveReport } = await import(
    resolve(REPO_ROOT, "packages/einvoice-conformance/dist/phive-report.js")
  );

  const ids = listFixtureIds();
  if (ids.length === 0) {
    throw new Error("No Nordic fixtures found");
  }

  const xmlDir = mkdtempSync(join(tmpdir(), "einvoice-nordics-ubl-"));
  const buildFailures = [];
  const validIds = [];

  try {
    for (const id of ids) {
      const input = JSON.parse(readFileSync(resolve(FIXTURES_DIR, id, "input.json"), "utf-8"));
      const evidencePath = resolve(FIXTURES_DIR, id, "vat-id-evidence.json");
      const vatIdEvidence = existsSync(evidencePath)
        ? JSON.parse(readFileSync(evidencePath, "utf-8"))
        : undefined;

      try {
        const built1 = buildInvoice(input, vatIdEvidence === undefined ? {} : { vatIdEvidence });
        const built2 = buildInvoice(input, vatIdEvidence === undefined ? {} : { vatIdEvidence });
        const xml1 = serializeUbl(built1.invoice, { profile: "peppol-bis-3.0" }).xml;
        const xml2 = serializeUbl(built2.invoice, { profile: "peppol-bis-3.0" }).xml;
        if (xml1 !== xml2) {
          throw new Error(`Non-deterministic UBL output for ${id}`);
        }
        writeFileSync(resolve(xmlDir, `${id}.xml`), xml1);
        validIds.push(id);
      } catch (error) {
        buildFailures.push({ id, detail: error.stack ?? error.message });
      }
    }

    for (const f of buildFailures) {
      console.log(`BUILD  FAIL  ${f.id}`);
      console.log(`       ${f.detail}`);
    }

    const phiveResults =
      validIds.length > 0 ? runPhiveBatch(xmlDir, validIds, parsePhiveReport) : [];

    for (const r of phiveResults) {
      console.log(`phive  ${r.valid ? "PASS" : "FAIL"}  ${r.id}`);
      if (!r.valid) {
        console.log(`       ${JSON.stringify(r.errors)}`);
      } else if (r.warnings?.length) {
        console.log(`       warnings: ${JSON.stringify(r.warnings)}`);
      }
    }

    const passed = phiveResults.filter((r) => r.valid).length;
    console.log(
      `\nNordic commerce fixtures: ${passed}/${ids.length} pass L1+L2 (phive Peppol BIS 3.0).`,
    );

    // Also verify Medusa adapter mapping -> buildInvoice -> serializeUbl for NO, DK, SE through phive.
    const jiti = createJiti(resolve(MEDUSA_SRC, "mapping/order-to-commerce-invoice-input.ts"));
    const { mapOrderToCommerceInvoiceInput } = await jiti.import(
      resolve(MEDUSA_SRC, "mapping/order-to-commerce-invoice-input.ts"),
    );
    const medusaSamples = [
      {
        id: "medusa-no-invoice",
        seller: {
          name: "Eksempel AS",
          countryCode: "NO",
          addressLine1: "Storgata 1",
          city: "Oslo",
          postCode: "0150",
          vatIdentifier: "NO987654325MVA",
          legalRegistrationIdentifier: "987654325",
          legalRegistrationIdentifierScheme: "0192",
          additionalLegalInformation: "Foretaksregisteret",
          electronicAddress: "987654325",
          electronicAddressScheme: "0192",
          vatArea: "non-EU",
        },
        order: {
          id: "order_no_1",
          display_id: 101,
          email: "kunde@norge.example",
          currency_code: "nok",
          customer: {
            company_name: "Norsk Kunde AS",
            email: "kunde@norge.example",
            metadata: { peppol_id: "0192:974760673", vat_id: "NO974760673MVA" },
          },
          billing_address: {
            country_code: "no",
            city: "Bergen",
            postal_code: "5003",
            address_1: "Bryggen 2",
            company: "Norsk Kunde AS",
          },
          shipping_address: null,
          items: [
            {
              id: "item_no_1",
              title: "Konsulenttjeneste",
              unit_price: 500,
              is_tax_inclusive: false,
              tax_lines: [{ rate: 25 }],
              detail: { quantity: 2 },
              requires_shipping: false,
            },
          ],
        },
      },
      {
        id: "medusa-dk-invoice",
        seller: {
          name: "Eksempel ApS",
          countryCode: "DK",
          addressLine1: "Strøget 1",
          city: "København K",
          postCode: "1050",
          vatIdentifier: "DK12345674",
          legalRegistrationIdentifier: "12345674",
          legalRegistrationIdentifierScheme: "0184",
          electronicAddress: "12345674",
          electronicAddressScheme: "0184",
          vatArea: "EU",
        },
        order: {
          id: "order_dk_1",
          display_id: 201,
          email: "kunde@danmark.example",
          currency_code: "dkk",
          customer: {
            company_name: "Kunde ApS",
            email: "kunde@danmark.example",
            metadata: { peppol_id: "0088:5790000000012", vat_id: "DK10000009" },
          },
          billing_address: {
            country_code: "dk",
            city: "Aarhus C",
            postal_code: "8000",
            address_1: "Søndergade 10",
            company: "Kunde ApS",
          },
          shipping_address: null,
          items: [
            {
              id: "item_dk_1",
              title: "Rådgivning",
              unit_price: 400,
              is_tax_inclusive: false,
              tax_lines: [{ rate: 25 }],
              detail: { quantity: 3 },
              requires_shipping: false,
            },
          ],
        },
      },
      {
        id: "medusa-se-invoice",
        seller: {
          name: "Exempel AB",
          countryCode: "SE",
          addressLine1: "Kungsgatan 1",
          city: "Stockholm",
          postCode: "11143",
          vatIdentifier: "SE556000000101",
          taxRegistrationIdentifier: "Godkänd för F-skatt",
          legalRegistrationIdentifier: "5560000001",
          legalRegistrationIdentifierScheme: "0007",
          electronicAddress: "5560000001",
          electronicAddressScheme: "0007",
          vatArea: "EU",
        },
        order: {
          id: "order_se_1",
          display_id: 301,
          email: "kund@sverige.example",
          currency_code: "sek",
          customer: {
            company_name: "Kund AB",
            email: "kund@sverige.example",
            metadata: { peppol_id: "0007:5560000019", vat_id: "SE556000001901" },
          },
          billing_address: {
            country_code: "se",
            city: "Göteborg",
            postal_code: "41101",
            address_1: "Avenyn 5",
            company: "Kund AB",
          },
          shipping_address: null,
          items: [
            {
              id: "item_se_1",
              title: "Konsultation",
              unit_price: 1000,
              is_tax_inclusive: false,
              tax_lines: [{ rate: 25 }],
              detail: { quantity: 2 },
              requires_shipping: false,
            },
          ],
        },
      },
    ];
    const medusaIds = [];
    for (const sample of medusaSamples) {
      const input = mapOrderToCommerceInvoiceInput(sample.order, {
        seller: sample.seller,
        kind: "invoice",
        issueDate: "2026-10-01",
        payment: { means: "58", iban: "NO9386011117947" },
      });
      const built = buildInvoice({
        ...input,
        document: { ...input.document, number: `${sample.seller.countryCode}-MEDUSA-1` },
      });
      const { xml } = serializeUbl(built.invoice, { profile: "peppol-bis-3.0" });
      writeFileSync(resolve(xmlDir, `${sample.id}.xml`), xml);
      medusaIds.push(sample.id);
    }
    const medusaPhive = runPhiveBatch(xmlDir, medusaIds, parsePhiveReport);
    for (const r of medusaPhive) {
      console.log(`phive  ${r.valid ? "PASS" : "FAIL"}  ${r.id}`);
      if (!r.valid) console.log(`       ${JSON.stringify(r.errors)}`);
    }
    const medusaPassed = medusaPhive.filter((r) => r.valid).length;
    console.log(
      `Medusa Nordic samples: ${medusaPassed}/${medusaIds.length} pass L1+L2 (phive Peppol BIS 3.0).`,
    );
    const totalPassed = passed + medusaPassed;
    const totalCount = ids.length + medusaIds.length;
    console.log(
      `\n${totalPassed}/${totalCount} Nordic fixtures and Medusa samples pass L1+L2 (phive Peppol BIS 3.0).`,
    );

    if (buildFailures.length > 0 || passed < ids.length || medusaPassed < medusaIds.length) {
      process.exitCode = 1;
    }
  } finally {
    rmSync(xmlDir, { recursive: true, force: true });
  }
}

main();
