import { configDefaults, coverageConfigDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/dist/**"],
    coverage: {
      include: ["src/**/*.{ts,tsx,mts}"],
      exclude: [
        ...coverageConfigDefaults.exclude,
        "src/index.ts",
        "src/provider.ts",
        "src/error-codes.ts",
      ],
      thresholds: {
        statements: 95,
        lines: 95,
        functions: 95,
        branches: 95,
      },
    },
  },
});
