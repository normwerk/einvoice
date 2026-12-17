#!/usr/bin/env node
/**
 * T-219: CLI runner that executes `EinvoiceDryRunService.runDryRunWithXml()` against a Vendure
 * worker config with zero DB/storage/counter/event writes, and writes `report.json` (PII-free) +
 * `xml/<fulfillmentId>.xml` compatible with `npx @normwerk/einvoice-conformance dry-run <outDir>`.
 *
 * Usage:
 *   einvoice-vendure-dry-run --config ./vendure-config.js [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--out einvoice-dry-run] [--include-issued true|false]
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { VendureConfig } from "@vendure/core";
import { exportVendureDryRun } from "../dry-run-export.js";
import { EinvoiceDryRunService } from "../dry-run.service.js";
import { EINVOICE_PLUGIN_OPTIONS, type EinvoiceVendurePluginOptions } from "../options.js";

export interface VendureDryRunCliArgs {
  readonly configPath: string;
  readonly outDir: string;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly includeIssued: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
): { readonly value: string; readonly nextIndex: number } {
  const arg = argv[index] ?? "";
  const eq = arg.indexOf("=");
  if (eq !== -1) {
    return { value: arg.slice(eq + 1), nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return { value: next, nextIndex: index + 1 };
}

export function parseVendureDryRunCliArgs(argv: readonly string[]): VendureDryRunCliArgs {
  let configPath: string | undefined;
  let outDir = "einvoice-dry-run";
  let fromDate: string | undefined;
  let toDate: string | undefined;
  let includeIssued = true;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    const key = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
    if (key === "--config") {
      const { value, nextIndex } = readFlagValue(argv, i, key);
      configPath = value;
      i = nextIndex;
    } else if (key === "--out") {
      const { value, nextIndex } = readFlagValue(argv, i, key);
      outDir = value;
      i = nextIndex;
    } else if (key === "--from") {
      const { value, nextIndex } = readFlagValue(argv, i, key);
      if (!ISO_DATE.test(value)) {
        throw new Error(`Invalid --from date "${value}" (expected YYYY-MM-DD).`);
      }
      fromDate = value;
      i = nextIndex;
    } else if (key === "--to") {
      const { value, nextIndex } = readFlagValue(argv, i, key);
      if (!ISO_DATE.test(value)) {
        throw new Error(`Invalid --to date "${value}" (expected YYYY-MM-DD).`);
      }
      toDate = value;
      i = nextIndex;
    } else if (key === "--include-issued") {
      const { value, nextIndex } = readFlagValue(argv, i, key);
      if (value !== "true" && value !== "false") {
        throw new Error(`Invalid --include-issued "${value}" (expected "true" or "false").`);
      }
      includeIssued = value === "true";
      i = nextIndex;
    } else {
      throw new Error(`Unknown argument "${arg}".`);
    }
  }

  if (configPath === undefined || configPath.trim() === "") {
    throw new Error(
      "Missing required --config <path> argument pointing to a VendureConfig module.",
    );
  }
  return {
    configPath,
    outDir,
    ...(fromDate === undefined ? {} : { fromDate }),
    ...(toDate === undefined ? {} : { toDate }),
    includeIssued,
  };
}

async function loadVendureConfig(configPath: string): Promise<VendureConfig> {
  const resolved = path.resolve(process.cwd(), configPath);
  const mod = (await import(pathToFileURL(resolved).href)) as {
    readonly config?: VendureConfig;
    readonly default?: VendureConfig | { readonly config?: VendureConfig };
  };
  const candidate =
    mod.config ??
    (mod.default && typeof mod.default === "object" && "config" in mod.default
      ? mod.default.config
      : mod.default);
  if (candidate === undefined || typeof candidate !== "object") {
    throw new Error(`Config module ${resolved} does not export "config" or default VendureConfig.`);
  }
  return candidate as VendureConfig;
}

export interface VendureDryRunCliDeps {
  readonly bootstrapWorker?: (config: VendureConfig) => Promise<{
    readonly app: {
      get<T>(token: unknown): T;
      close(): Promise<void>;
    };
  }>;
}

export async function runVendureDryRunCli(
  argv: readonly string[],
  deps: VendureDryRunCliDeps = {},
): Promise<void> {
  const args = parseVendureDryRunCliArgs(argv);
  const config = await loadVendureConfig(args.configPath);
  const vendureCore = await import("@vendure/core");
  const bootstrap = deps.bootstrapWorker ?? vendureCore.bootstrapWorker;
  const { app } = await bootstrap(config);
  try {
    const ctx = await (
      app.get(vendureCore.RequestContextService) as {
        create(opts: { apiType: "admin" }): Promise<import("@vendure/core").RequestContext>;
      }
    ).create({ apiType: "admin" });
    const dryRunService = app.get<EinvoiceDryRunService>(EinvoiceDryRunService);
    const pluginOptions = app.get<EinvoiceVendurePluginOptions>(EINVOICE_PLUGIN_OPTIONS);
    const { report, xml } = await dryRunService.runDryRunWithXml(ctx, {
      ...(args.fromDate === undefined ? {} : { fromDate: args.fromDate }),
      ...(args.toDate === undefined ? {} : { toDate: args.toDate }),
      includeIssued: args.includeIssued,
    });
    const outDir = path.resolve(process.cwd(), args.outDir);
    const exported = exportVendureDryRun({
      report,
      xml,
      outDir,
      shopPdf: pluginOptions.basePdf !== undefined,
    });
    console.log(
      `einvoice-vendure: dry run of ${exported.header.scope.orders} orders, ` +
        `${exported.header.scope.fulfillments} fulfillments — ${exported.assessments.length} assessments, ` +
        `${xml.size} XML files written to ${outDir}. ` +
        `Validate and render: npx @normwerk/einvoice-conformance dry-run ${outDir}`,
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  runVendureDryRunCli(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
