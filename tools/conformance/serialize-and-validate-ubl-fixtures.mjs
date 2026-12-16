#!/usr/bin/env node
/**
 * L1+L2 UBL conformance gate: serializes every fixture in `fixtures/` with
 * `@normwerk/einvoice-ubl` and validates:
 *   1. `xrechnung-3.0-ubl` through the real KoSIT validator (14/14).
 *   2. `peppol-bis-3.0` (with Peppol BIS Billing 3.0 wire headers / EAS)
 *      through the real Helger `phive` validator (14/14).
 * Also verifies deterministic byte-identical output across two serializations.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = resolve(REPO_ROOT, "fixtures");
const KOSIT_IMAGE = "einvoice-conformance-kosit:local";
const PHIVE_IMAGE = "einvoice-conformance-phive:local";
const PEPPOL_SPEC_ID = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
const PEPPOL_PROCESS_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

function listFixtureIds() {
  return readdirSync(FIXTURES_DIR)
    .filter((name) => {
      try {
        readFileSync(resolve(FIXTURES_DIR, name, "input.json"));
        return true;
      } catch {
        return false;
      }
    })
    .sort();
}

function adaptPartyForPeppol(party, buyerReference, isBuyer) {
  if (party.electronicAddressScheme !== "EM" && party.electronicAddress) {
    return party;
  }
  if (party.countryCode === "DE" && party.vatIdentifier) {
    return {
      ...party,
      electronicAddress: party.vatIdentifier,
      electronicAddressScheme: "9930",
    };
  }
  if (party.countryCode === "FR" && party.vatIdentifier) {
    return {
      ...party,
      electronicAddress: party.vatIdentifier,
      electronicAddressScheme: "9957",
    };
  }
  if (isBuyer && buyerReference && /^\d{2,12}-/.test(buyerReference)) {
    return {
      ...party,
      electronicAddress: buyerReference,
      electronicAddressScheme: "0204",
    };
  }
  return {
    ...party,
    electronicAddress: isBuyer ? "4000000000006" : "4000000000013",
    electronicAddressScheme: "0088",
  };
}

function adaptForPeppol(invoice) {
  return {
    ...invoice,
    specificationIdentifier: PEPPOL_SPEC_ID,
    businessProcessType: invoice.businessProcessType ?? PEPPOL_PROCESS_ID,
    seller: adaptPartyForPeppol(invoice.seller, invoice.buyerReference, false),
    buyer: adaptPartyForPeppol(invoice.buyer, invoice.buyerReference, true),
  };
}

function runKositBatch(xmlDir, ids, parseKositReport) {
  const outDir = mkdtempSync(join(tmpdir(), "einvoice-ubl-kosit-out-"));
  try {
    // KoSIT exits non-zero if any document is invalid; parse the emitted reports.
    spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "-v",
        `${xmlDir}:/data:ro`,
        "-v",
        `${outDir}:/out`,
        KOSIT_IMAGE,
        "-o",
        "/out",
        ...ids.map((id) => `/data/${id}.xml`),
      ],
      { stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
    );

    return ids.map((id) => {
      const reportPath = resolve(outDir, `${id}-report.xml`);
      if (!existsSync(reportPath)) {
        return { id, valid: false, detail: "KoSIT produced no report" };
      }
      const report = parseKositReport(readFileSync(reportPath, "utf-8"));
      return {
        id,
        valid: report.valid,
        detail: report.valid ? "" : JSON.stringify(report.messages),
      };
    });
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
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
      detail: entry.valid ? "" : JSON.stringify(entry.errors),
    };
  });
}

async function main() {
  const { serializeUbl } = await import(resolve(REPO_ROOT, "packages/einvoice-ubl/dist/index.js"));
  const { parseKositReport } = await import(
    resolve(REPO_ROOT, "packages/einvoice-conformance/dist/kosit-report.js")
  );
  const { parsePhiveReport } = await import(
    resolve(REPO_ROOT, "packages/einvoice-conformance/dist/phive-report.js")
  );

  const ids = listFixtureIds();
  const xrDir = mkdtempSync(join(tmpdir(), "einvoice-ubl-xr-"));
  const peppolDir = mkdtempSync(join(tmpdir(), "einvoice-ubl-peppol-"));

  try {
    for (const id of ids) {
      const invoice = JSON.parse(readFileSync(resolve(FIXTURES_DIR, id, "input.json"), "utf-8"));

      const xr1 = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" }).xml;
      const xr2 = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" }).xml;
      if (xr1 !== xr2) {
        throw new Error(`Non-deterministic xrechnung-3.0-ubl serialization for ${id}`);
      }
      writeFileSync(resolve(xrDir, `${id}.xml`), xr1);

      const peppolInvoice = adaptForPeppol(invoice);
      const pp1 = serializeUbl(peppolInvoice, { profile: "peppol-bis-3.0" }).xml;
      const pp2 = serializeUbl(peppolInvoice, { profile: "peppol-bis-3.0" }).xml;
      if (pp1 !== pp2) {
        throw new Error(`Non-deterministic peppol-bis-3.0 serialization for ${id}`);
      }
      writeFileSync(resolve(peppolDir, `${id}.xml`), pp1);
    }

    const kositResults = runKositBatch(xrDir, ids, parseKositReport);
    const phiveResults = runPhiveBatch(peppolDir, ids, parsePhiveReport);

    for (const r of kositResults) {
      console.log(`KoSIT  ${r.valid ? "PASS" : "FAIL"}  ${r.id}`);
      if (!r.valid) console.log(`       ${r.detail}`);
    }
    for (const r of phiveResults) {
      console.log(`phive  ${r.valid ? "PASS" : "FAIL"}  ${r.id}`);
      if (!r.valid) console.log(`       ${r.detail}`);
    }

    const kositPassed = kositResults.filter((r) => r.valid).length;
    const phivePassed = phiveResults.filter((r) => r.valid).length;
    const totalPassed = kositPassed + phivePassed;
    const totalCount = kositResults.length + phiveResults.length;

    console.log(
      `\n${totalPassed}/${totalCount} UBL fixture runs pass L1+L2 ` +
        `(KoSIT XRechnung UBL: ${kositPassed}/${kositResults.length}; phive Peppol BIS 3.0: ${phivePassed}/${phiveResults.length}).`,
    );

    if (totalPassed < totalCount) {
      process.exitCode = 1;
    }
  } finally {
    rmSync(xrDir, { recursive: true, force: true });
    rmSync(peppolDir, { recursive: true, force: true });
  }
}

main();
