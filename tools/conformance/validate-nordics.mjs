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

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = resolve(REPO_ROOT, "packages/einvoice-commerce/fixtures-nordics");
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
      `\n${passed}/${ids.length} Nordic commerce fixtures pass L1+L2 (phive Peppol BIS 3.0).`,
    );

    if (buildFailures.length > 0 || passed < ids.length) {
      process.exitCode = 1;
    }
  } finally {
    rmSync(xmlDir, { recursive: true, force: true });
  }
}

main();
