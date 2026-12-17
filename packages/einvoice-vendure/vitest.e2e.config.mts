import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.e2e.test.ts"],
    exclude: [...configDefaults.exclude, "**/dist/**"],
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
