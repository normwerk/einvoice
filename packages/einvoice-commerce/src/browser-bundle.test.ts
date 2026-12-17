import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../..");

const NODE_BUILTIN_IMPORT =
  /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["'](?:node:[^"']+|fs|path|crypto|os|child_process|stream|util|buffer|http|https|net|tls|url|module)(?:\/[^"']*)?["']/g;

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      results.push(full);
    }
  }
  return results;
}

describe("browser bundle compatibility", () => {
  it("contains zero node:* or Node built-in imports in @normwerk/einvoice-commerce and @normwerk/einvoice-model", () => {
    const sourceDirs = [
      join(REPO_ROOT, "packages/einvoice-commerce/src"),
      join(REPO_ROOT, "packages/einvoice-model/src"),
    ];
    for (const dir of sourceDirs) {
      for (const file of collectSourceFiles(dir)) {
        const content = readFileSync(file, "utf8");
        const matches = content.match(NODE_BUILTIN_IMPORT);
        expect(matches, `Unexpected Node built-in import in ${file}`).toBeNull();
      }
    }
  });

  it("bundles @normwerk/einvoice-commerce and @normwerk/einvoice-model cleanly for platform: browser", async () => {
    const require = createRequire(import.meta.url);
    const viteEntry = require.resolve("vite", {
      paths: [dirname(require.resolve("vitest"))],
    });
    const viteRequire = createRequire(viteEntry);
    const esbuild = viteRequire("esbuild") as {
      build(options: Record<string, unknown>): Promise<{
        readonly errors: readonly unknown[];
        readonly outputFiles?: readonly { readonly text: string }[];
      }>;
    };

    const commerceEntry = join(REPO_ROOT, "packages/einvoice-commerce/src/index.ts");
    const modelEntry = join(REPO_ROOT, "packages/einvoice-model/src/index.ts");

    const result = await esbuild.build({
      stdin: {
        contents: [
          'export { buildInvoice, selectProfile, validateCommerceInvoiceInput } from "@normwerk/einvoice-commerce";',
          'export { validateModel, EinvoiceError } from "@normwerk/einvoice-model";',
        ].join("\n"),
        resolveDir: HERE,
        loader: "ts",
      },
      bundle: true,
      write: false,
      platform: "browser",
      format: "esm",
      mainFields: ["browser", "module", "main"],
      alias: {
        "@normwerk/einvoice-commerce": commerceEntry,
        "@normwerk/einvoice-model": modelEntry,
      },
    });

    expect(result.errors).toEqual([]);
    expect(result.outputFiles).toHaveLength(1);
    const bundledCode = result.outputFiles?.[0]?.text ?? "";
    expect(bundledCode.length).toBeGreaterThan(1000);
    expect(bundledCode).not.toMatch(/["']node:[^"']+["']/);
  });
});
