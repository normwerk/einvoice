import { configDefaults, coverageConfigDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The compiled copies of the tests in dist/ are not run: vitest 4 no longer excludes dist/ itself.
    exclude: [...configDefaults.exclude, "**/dist/**"],
    coverage: {
      // Every source file counts, loaded by a test or not — vitest 4 reports only loaded files by default.
      include: ["src/**/*.{ts,tsx,mts}"],
      exclude: [
        ...coverageConfigDefaults.exclude,
        // Serialization-plan interfaces/type aliases only (ADR-004) — no runtime logic.
        "src/plan-types.ts",
      ],
      thresholds: {
        statements: 95,
        lines: 95,
        functions: 95,
        branches: 90,
      },
    },
  },
});
