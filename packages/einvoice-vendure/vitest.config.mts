import { configDefaults, coverageConfigDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/dist/**", "**/*.e2e.test.ts"],
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        ...coverageConfigDefaults.exclude,
        "src/index.ts",
        "src/dashboard/**",
        "src/api/schema.ts",
        "**/*.e2e.test.ts",
      ],
      thresholds: {
        statements: 88,
        lines: 90,
        functions: 90,
        branches: 74,
      },
    },
  },
});
