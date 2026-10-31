import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  testIgnore: "medicion/**",
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  reporter: "list",
});
