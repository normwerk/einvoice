#!/usr/bin/env node
/**
 * L1+L2 Benelux conformance gate: builds every fixture under
 * `packages/einvoice-commerce/fixtures-benelux/` via `buildInvoice()`,
 * serializes to UBL 2.1 with `serializeUbl(..., { profile: "peppol-bis-3.0" })`,
 * verifies deterministic output across two runs, and validates all documents
 * (plus Medusa BE and NL samples) against Helger `phive` (Peppol BIS Billing 3.0)
 * with 0 fatal errors.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = resolve(REPO_ROOT, "packages/einvoice-commerce/fixtures-benelux");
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
    throw new Error("No Benelux fixtures found");
  }

  const xmlDir = mkdtempSync(join(tmpdir(), "einvoice-benelux-ubl-"));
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
      `\nBenelux commerce fixtures: ${passed}/${ids.length} pass L1+L2 (phive Peppol BIS 3.0).`,
    );

    // Also verify Medusa adapter mapping -> buildInvoice -> serializeUbl for BE and NL through phive.
    const jiti = createJiti(resolve(MEDUSA_SRC, "mapping/order-to-commerce-invoice-input.ts"));
    const { mapOrderToCommerceInvoiceInput } = await jiti.import(
      resolve(MEDUSA_SRC, "mapping/order-to-commerce-invoice-input.ts"),
    );
    const medusaSamples = [
      {
        id: "medusa-be-invoice",
        iban: "BE68539007547034",
        seller: {
          name: "Voorbeeld BV",
          countryCode: "BE",
          addressLine1: "Wetstraat 1",
          city: "Brussel",
          postCode: "1000",
          vatIdentifier: "BE0200065765",
          legalRegistrationIdentifier: "0200065765",
          legalRegistrationIdentifierScheme: "0208",
          electronicAddress: "0200065765",
          electronicAddressScheme: "0208",
          vatArea: "EU",
        },
        order: {
          id: "order_be_1",
          display_id: 401,
          email: "klant@belgie.example",
          currency_code: "eur",
          customer: {
            company_name: "Klant NV",
            email: "klant@belgie.example",
            metadata: { peppol_id: "0208:0123456749", vat_id: "BE0123456749" },
          },
          billing_address: {
            country_code: "be",
            city: "Antwerpen",
            postal_code: "2000",
            address_1: "Meir 10",
            company: "Klant NV",
          },
          shipping_address: null,
          items: [
            {
              id: "item_be_1",
              title: "Adviesdiensten",
              unit_price: 500,
              is_tax_inclusive: false,
              tax_lines: [{ rate: 21 }],
              detail: { quantity: 2 },
              requires_shipping: false,
            },
          ],
        },
      },
      {
        id: "medusa-nl-invoice",
        iban: "NL91ABNA0417164300",
        seller: {
          name: "Voorbeeld B.V.",
          countryCode: "NL",
          addressLine1: "Damrak 1",
          city: "Amsterdam",
          postCode: "1012 LG",
          vatIdentifier: "NL123456782B01",
          legalRegistrationIdentifier: "12345678",
          legalRegistrationIdentifierScheme: "0106",
          electronicAddress: "12345678",
          electronicAddressScheme: "0106",
          vatArea: "EU",
        },
        order: {
          id: "order_nl_1",
          display_id: 501,
          email: "koper@nederland.example",
          currency_code: "eur",
          customer: {
            company_name: "Koper B.V.",
            email: "koper@nederland.example",
            metadata: { peppol_id: "0106:87654321", vat_id: "NL800000006B01" },
          },
          billing_address: {
            country_code: "nl",
            city: "Utrecht",
            postal_code: "3511 AB",
            address_1: "Oudegracht 5",
            company: "Koper B.V.",
          },
          shipping_address: null,
          items: [
            {
              id: "item_nl_1",
              title: "Consultancy",
              unit_price: 500,
              is_tax_inclusive: false,
              tax_lines: [{ rate: 21 }],
              detail: { quantity: 3 },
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
        payment: { means: "58", iban: sample.iban },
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
      `Medusa Benelux samples: ${medusaPassed}/${medusaIds.length} pass L1+L2 (phive Peppol BIS 3.0).`,
    );
    const totalPassed = passed + medusaPassed;
    const totalCount = ids.length + medusaIds.length;
    console.log(
      `\n${totalPassed}/${totalCount} Benelux fixtures and Medusa samples pass L1+L2 (phive Peppol BIS 3.0).`,
    );

    if (buildFailures.length > 0 || passed < ids.length || medusaPassed < medusaIds.length) {
      process.exitCode = 1;
    }
  } finally {
    rmSync(xmlDir, { recursive: true, force: true });
  }
}

main();
