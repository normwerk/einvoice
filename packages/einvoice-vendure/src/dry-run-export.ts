/**
 * T-219: Exports a `VendureDryRunReport` (plus planned invoice XMLs) to the directory layout
 * consumed by `pnpm conformance dry-run <outDir>` (`report.json` without PII + `xml/<fulfillmentId>.xml`).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type {
  Assessment,
  DryRunReport,
  PackageVersion,
  PreflightCheck,
  RunLimitationCode,
} from "@normwerk/einvoice-conformance" with { "resolution-mode": "import" };
import type { DryRunAssessment, VendureDryRunReport } from "./dry-run.service.js";
import { errorDocsUrl } from "./errors.js";

const REPORT_FILE = "report.json";
const XML_DIR = "xml";
const MARKDOWN_FILE = "report.md";

const PLUGIN_NAME = "@normwerk/einvoice-vendure";
const CORE_PACKAGES = [
  "@normwerk/einvoice-commerce",
  "@normwerk/einvoice-cii",
  "@normwerk/einvoice-ubl",
  "@normwerk/einvoice-model",
] as const;

const RULE_MODULES = [
  "tax-rules.js",
  "rules/de.js",
  "rules/no.js",
  "rules/dk.js",
  "rules/se.js",
  "de-vat-rates.js",
  "se-vat-rates.js",
  "identifiers.js",
  "supported-jurisdictions.js",
] as const;

const DEFAULT_REASON = "The error reference explains this code.";

const STATIC_REASONS: Readonly<Record<string, string>> = {
  VAT_OVERCHARGED:
    "The e-invoice states less VAT than the shop charged; the buyer overpaid the difference.",
  VAT_DIFFERS_FROM_MEDUSA:
    "The buyer paid the invoice total, while the shop's VAT figure differs from the e-invoice's.",
  INVOICE_VAT_ABOVE_CHARGED: "The e-invoice would state more VAT than the shop charged.",
  INVOICE_TOTAL_MISMATCH: "The e-invoice total does not match what the shop charged.",
  CHARGED_TOTALS_MISSING: "The order carries no totals to reconcile the e-invoice against.",
  MISSING_BUYER_COUNTRY: "The order has no billing or shipping country code.",
  UNSUPPORTED_BUYER_COUNTRY: "The buyer country is not supported by this release.",
  UNSUPPORTED_BUYER_COUNTRY_CLEARANCE:
    "The buyer country requires its own national clearance XML format.",
  VAT_ID_UNVERIFIED: "An intra-EU B2B supply requires a verified buyer VAT-ID.",
  NO_VAT_CHARGED: "The shop charged no VAT on this domestic order.",
};

/** Safe file name for an invoice's planned XML under `xml/`. */
export function xmlFileName(fulfillmentId: string): string {
  return `${fulfillmentId.replace(/[^A-Za-z0-9_-]/g, "_")}.xml`;
}

function readPackageVersionAbove(startDir: string, packageName: string): string {
  let dir = startDir;
  while (dir !== path.dirname(dir)) {
    const candidate = path.join(dir, "package.json");
    if (existsSync(candidate)) {
      const pkg = JSON.parse(readFileSync(candidate, "utf8")) as {
        readonly name?: string;
        readonly version?: string;
      };
      if (pkg.name === packageName && pkg.version !== undefined) {
        return pkg.version;
      }
    }
    dir = path.dirname(dir);
  }
  return "unknown";
}

function resolvePackageDir(packageName: string): string | undefined {
  try {
    return path.dirname(require.resolve(packageName));
  } catch {
    return undefined;
  }
}

export interface InstalledVendureDryRunVersions {
  readonly pluginVersion: string;
  readonly platformVersion: string;
  readonly coreVersions: readonly PackageVersion[];
  readonly rulesSha256: string;
}

export function installedVendureDryRunVersions(): InstalledVendureDryRunVersions {
  const pluginVersion = readPackageVersionAbove(__dirname, PLUGIN_NAME);
  const vendureDir = resolvePackageDir("@vendure/core");
  const platformVersion =
    vendureDir !== undefined ? readPackageVersionAbove(vendureDir, "@vendure/core") : "unknown";

  const coreVersions: PackageVersion[] = CORE_PACKAGES.map((name) => {
    const dir = resolvePackageDir(name);
    return {
      name,
      version: dir !== undefined ? readPackageVersionAbove(dir, name) : "unknown",
    };
  });

  const hash = createHash("sha256");
  const commerceDir = resolvePackageDir("@normwerk/einvoice-commerce");
  if (commerceDir !== undefined) {
    for (const file of RULE_MODULES) {
      const fullPath = path.join(commerceDir, file);
      if (existsSync(fullPath)) {
        hash.update(readFileSync(fullPath));
      }
    }
  }

  return {
    pluginVersion,
    platformVersion,
    coreVersions,
    rulesSha256: hash.digest("hex"),
  };
}

export interface ExportVendureDryRunOptions {
  readonly report: VendureDryRunReport;
  readonly xml: ReadonlyMap<string, string>;
  readonly outDir: string;
  readonly preflight?: readonly PreflightCheck[];
  readonly shopPdf?: boolean;
  readonly pluginVersion?: string;
  readonly platformVersion?: string;
  readonly coreVersions?: readonly PackageVersion[];
  readonly rulesSha256?: string;
}

function reasonForCode(code: string): string {
  return STATIC_REASONS[code] ?? DEFAULT_REASON;
}

function mapAssessment(assessment: DryRunAssessment): Assessment {
  if (assessment.type === "credit-note") {
    return {
      document: {
        type: "credit-note",
        orderId: assessment.orderId,
        trigger: "refund",
        refundId: assessment.refundId ?? "",
      },
      outcome: { class: "not-assessed", limitation: "CREDIT_NOTES_NOT_ASSESSED" },
    };
  }
  const document = {
    type: "invoice" as const,
    orderId: assessment.orderId,
    fulfillmentId: assessment.fulfillmentId ?? "",
  };
  switch (assessment.outcome.class) {
    case "would-issue":
      return {
        document,
        outcome: {
          class: "would-issue",
          profile: assessment.outcome.profile,
          validation: { status: "not-run" },
        },
      };
    case "would-issue-with-notice":
      return {
        document,
        outcome: {
          class: "would-issue-with-notice",
          profile: assessment.outcome.profile,
          notice: {
            code: assessment.outcome.noticeCode,
            reason: reasonForCode(assessment.outcome.noticeCode),
            docsUrl: errorDocsUrl(assessment.outcome.noticeCode),
          },
          validation: { status: "not-run" },
        },
      };
    case "would-refuse":
      return {
        document,
        outcome: {
          class: "would-refuse",
          refusal: {
            code: assessment.outcome.code,
            reason: reasonForCode(assessment.outcome.code),
            docsUrl: assessment.outcome.docsUrl,
          },
        },
      };
    case "not-assessed":
      return {
        document,
        outcome: { class: "not-assessed", limitation: "CREDIT_NOTES_NOT_ASSESSED" },
      };
  }
}

export function toConformanceDryRunReport(
  options: Omit<ExportVendureDryRunOptions, "outDir" | "xml">,
): DryRunReport {
  const { report } = options;
  const installed =
    options.pluginVersion !== undefined &&
    options.platformVersion !== undefined &&
    options.coreVersions !== undefined &&
    options.rulesSha256 !== undefined
      ? undefined
      : installedVendureDryRunVersions();

  const pluginVersion = options.pluginVersion ?? installed?.pluginVersion ?? "unknown";
  const platformVersion = options.platformVersion ?? installed?.platformVersion ?? "unknown";
  const core = options.coreVersions ?? installed?.coreVersions ?? [];
  const rulesSha256 = options.rulesSha256 ?? installed?.rulesSha256 ?? "";

  const selection =
    report.scope.fromDate !== null && report.scope.toDate !== null
      ? ({ kind: "period", from: report.scope.fromDate, to: report.scope.toDate } as const)
      : ({ kind: "orders", requested: report.scope.orders } as const);

  const runLimitations: RunLimitationCode[] = options.shopPdf ? ["SHOP_PDF_NOT_ASSESSED"] : [];

  return {
    schemaVersion: 1,
    header: {
      startedAt: report.generatedAt,
      plugin: { name: PLUGIN_NAME, version: pluginVersion },
      platform: { name: "Vendure", version: platformVersion },
      nodeVersion: process.versions.node,
      core,
      rulesSha256,
      scope: {
        selection,
        orders: report.scope.orders,
        fulfillments: report.scope.fulfillments,
        skipped: {
          alreadyInvoiced: report.scope.alreadyInvoiced,
          canceled: report.scope.canceled,
        },
        vatIdChecks: {
          distinct: report.vatIdChecks.distinct,
          confirmed: report.vatIdChecks.valid,
          notConfirmed: report.vatIdChecks.invalid,
          unavailable: report.vatIdChecks.unavailable,
        },
      },
    },
    preflight: options.preflight ?? [],
    validation: { status: "not-run", reason: "not-requested" },
    assessments: report.assessments.map(mapAssessment),
    runLimitations,
  };
}

/**
 * Writes `report.json` (zero PII) and `xml/<fulfillmentId>.xml` into `outDir` in the exact layout
 * expected by `pnpm conformance dry-run <outDir>`.
 */
export function exportVendureDryRun(options: ExportVendureDryRunOptions): DryRunReport {
  const { outDir, xml } = options;
  if (
    existsSync(outDir) &&
    readdirSync(outDir).length > 0 &&
    !existsSync(path.join(outDir, REPORT_FILE))
  ) {
    throw new Error(
      `${outDir} holds unrelated files and no prior ${REPORT_FILE}: pass an empty or new directory as --out.`,
    );
  }
  const xmlDir = path.join(outDir, XML_DIR);
  rmSync(xmlDir, { recursive: true, force: true });
  rmSync(path.join(outDir, MARKDOWN_FILE), { force: true });
  mkdirSync(xmlDir, { recursive: true });

  for (const [fulfillmentId, document] of xml) {
    writeFileSync(path.join(xmlDir, xmlFileName(fulfillmentId)), document, "utf8");
  }

  const conformanceReport = toConformanceDryRunReport(options);
  writeFileSync(
    path.join(outDir, REPORT_FILE),
    `${JSON.stringify(conformanceReport, null, 2)}\n`,
    "utf8",
  );
  return conformanceReport;
}
