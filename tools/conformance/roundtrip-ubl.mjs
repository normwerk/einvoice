#!/usr/bin/env node
/**
 * L5 round-trip conformance gate (UBL): serializes every fixture in `fixtures/`
 * with `@normwerk/einvoice-ubl`, parses each XML independently in Java using
 * `ph-ubl21` (`docker/phive` `--extract` — OASIS UBL 2.1 JAXB unmarshaller),
 * compares every extracted identifier, date, currency, line, VAT group, and
 * monetary total back against the input `Invoice` model, and independently
 * recomputes document/VAT arithmetic from the extracted values.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = resolve(REPO_ROOT, "fixtures");
const PHIVE_IMAGE = "einvoice-conformance-phive:local";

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

function sameAmount(a, b) {
  if (a === undefined || b === undefined) return false;
  return Math.abs(Number(a) - Number(b)) < 1e-9;
}

function toCents(amount) {
  return Math.round(Number(amount) * 100);
}

function verifyExtractedAgainstModel(extracted, invoice) {
  const mismatches = [];
  const checkStr = (term, actual, expected) => {
    if (actual !== expected) {
      mismatches.push({ term, expected, actual });
    }
  };
  const checkAmt = (term, actual, expected) => {
    if (expected === undefined) return;
    if (!sameAmount(actual, expected)) {
      mismatches.push({ term, expected, actual });
    }
  };

  const expectedDocType = invoice.typeCode === "381" ? "CreditNote" : "Invoice";
  checkStr("documentType", extracted.documentType, expectedDocType);
  checkStr("BT-1 invoice number", extracted.id, invoice.number);
  checkStr("BT-2 issue date", extracted.issueDate, invoice.issueDate);
  checkStr("BT-3 type code", extracted.typeCode, invoice.typeCode);
  checkStr("BT-5 currency", extracted.currencyCode, invoice.currencyCode);

  const t = extracted.totals ?? {};
  checkAmt(
    "BT-106 sum of line net amounts",
    t.lineExtensionAmount,
    invoice.totals.sumOfLineNetAmounts,
  );
  checkAmt("BT-107 sum of allowances", t.allowanceTotalAmount, invoice.totals.sumOfAllowances);
  checkAmt("BT-108 sum of charges", t.chargeTotalAmount, invoice.totals.sumOfCharges);
  checkAmt("BT-109 total without VAT", t.taxExclusiveAmount, invoice.totals.totalAmountWithoutVat);
  checkAmt("BT-112 total with VAT", t.taxInclusiveAmount, invoice.totals.totalAmountWithVat);
  checkAmt("BT-113 paid amount", t.prepaidAmount, invoice.totals.paidAmount);
  checkAmt("BT-114 rounding amount", t.payableRoundingAmount, invoice.totals.roundingAmount);
  checkAmt("BT-115 amount due", t.payableAmount, invoice.totals.amountDueForPayment);

  const taxTotal = extracted.taxTotal ?? {};
  const expectedVat =
    invoice.totals.totalVatAmount ??
    String(invoice.vatBreakdown.reduce((sum, g) => sum + Number(g.taxAmount), 0));
  checkAmt("BT-110 total VAT", taxTotal.taxAmount, expectedVat);

  const subs = taxTotal.subtotals ?? [];
  checkStr("BG-23 VAT breakdown count", String(subs.length), String(invoice.vatBreakdown.length));
  for (const g of invoice.vatBreakdown) {
    const match = subs.find(
      (s) => s.categoryCode === g.categoryCode && sameAmount(s.percent ?? "0", g.rate ?? "0"),
    );
    const label = `BG-23 ${g.categoryCode} ${g.rate ?? "0"}%`;
    checkAmt(`${label} taxable (BT-116)`, match?.taxableAmount, g.taxableAmount);
    checkAmt(`${label} tax (BT-117)`, match?.taxAmount, g.taxAmount);
  }

  const lines = extracted.lines ?? [];
  checkStr("BG-25 line count", String(lines.length), String(invoice.lines.length));
  invoice.lines.forEach((line, index) => {
    const exLine = lines[index] ?? {};
    checkStr(`line ${index + 1} BT-126 identifier`, exLine.id, line.identifier);
    checkAmt(`line ${index + 1} BT-129 quantity`, exLine.quantity, line.quantity);
    checkStr(`line ${index + 1} BT-130 unitCode`, exLine.unitCode, line.unitCode);
    checkAmt(`line ${index + 1} BT-131 net amount`, exLine.lineExtensionAmount, line.netAmount);
  });

  // Independent arithmetic recomputation from the ph-ubl21 parsed values:
  const sumLinesCents = lines.reduce((sum, l) => sum + toCents(l.lineExtensionAmount), 0);
  if (sumLinesCents !== toCents(t.lineExtensionAmount)) {
    mismatches.push({
      term: "arithmetic BT-106 = sum(BT-131)",
      expected: (sumLinesCents / 100).toFixed(2),
      actual: t.lineExtensionAmount,
    });
  }

  const allowancesCents = toCents(t.allowanceTotalAmount ?? "0");
  const chargesCents = toCents(t.chargeTotalAmount ?? "0");
  const expectedNetCents = sumLinesCents - allowancesCents + chargesCents;
  if (expectedNetCents !== toCents(t.taxExclusiveAmount)) {
    mismatches.push({
      term: "arithmetic BT-109 = BT-106 - BT-107 + BT-108",
      expected: (expectedNetCents / 100).toFixed(2),
      actual: t.taxExclusiveAmount,
    });
  }

  const sumTaxableCents = subs.reduce((sum, s) => sum + toCents(s.taxableAmount), 0);
  if (sumTaxableCents !== toCents(t.taxExclusiveAmount)) {
    mismatches.push({
      term: "arithmetic sum(BT-116) = BT-109",
      expected: (sumTaxableCents / 100).toFixed(2),
      actual: t.taxExclusiveAmount,
    });
  }

  const sumTaxCents = subs.reduce((sum, s) => sum + toCents(s.taxAmount), 0);
  if (sumTaxCents !== toCents(taxTotal.taxAmount)) {
    mismatches.push({
      term: "arithmetic BT-110 = sum(BT-117)",
      expected: (sumTaxCents / 100).toFixed(2),
      actual: taxTotal.taxAmount,
    });
  }

  const expectedGrossCents = toCents(t.taxExclusiveAmount) + toCents(taxTotal.taxAmount);
  if (expectedGrossCents !== toCents(t.taxInclusiveAmount)) {
    mismatches.push({
      term: "arithmetic BT-112 = BT-109 + BT-110",
      expected: (expectedGrossCents / 100).toFixed(2),
      actual: t.taxInclusiveAmount,
    });
  }

  const expectedDueCents =
    toCents(t.taxInclusiveAmount) -
    toCents(t.prepaidAmount ?? "0") +
    toCents(t.payableRoundingAmount ?? "0");
  if (expectedDueCents !== toCents(t.payableAmount)) {
    mismatches.push({
      term: "arithmetic BT-115 = BT-112 - BT-113 + BT-114",
      expected: (expectedDueCents / 100).toFixed(2),
      actual: t.payableAmount,
    });
  }

  return mismatches;
}

async function main() {
  const { serializeUbl } = await import(resolve(REPO_ROOT, "packages/einvoice-ubl/dist/index.js"));

  const ids = listFixtureIds();
  const scratch = mkdtempSync(join(tmpdir(), "einvoice-ubl-roundtrip-"));

  try {
    const models = new Map();
    for (const id of ids) {
      const invoice = JSON.parse(readFileSync(resolve(FIXTURES_DIR, id, "input.json"), "utf-8"));
      const { xml } = serializeUbl(invoice, { profile: "xrechnung-3.0-ubl" });
      writeFileSync(resolve(scratch, `${id}.xml`), xml);
      models.set(id, invoice);
    }

    const stdout = execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "-v",
        `${scratch}:/data:ro`,
        PHIVE_IMAGE,
        "--extract",
        ...ids.map((id) => `/data/${id}.xml`),
      ],
      { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );

    const jsonStart = stdout.indexOf("{");
    const jsonEnd = stdout.lastIndexOf("}");
    const parsed = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1));
    const byFile = new Map(parsed.results.map((r) => [r.file, r]));

    let failed = 0;
    for (const id of ids) {
      const extracted = byFile.get(`/data/${id}.xml`);
      if (!extracted) {
        failed++;
        console.log(`FAIL  ${id}  (ph-ubl21 returned no extraction result)`);
        continue;
      }
      const mismatches = verifyExtractedAgainstModel(extracted, models.get(id));
      if (mismatches.length === 0) {
        console.log(`PASS  ${id}  (ph-ubl21 parsed + arithmetic verified)`);
      } else {
        failed++;
        console.log(`FAIL  ${id}  (${mismatches.length} mismatch(es))`);
        for (const m of mismatches) {
          console.log(`      ${m.term}: expected ${m.expected}, got ${m.actual ?? "nothing"}`);
        }
      }
    }

    console.log(
      `\n${ids.length - failed}/${ids.length} UBL fixtures round-trip clean through ph-ubl21 (L5): ` +
        "parsed, compared against model, and arithmetic verified.",
    );
    if (failed > 0) process.exitCode = 1;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

main();
