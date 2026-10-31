import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./medicion",
  testMatch: "*.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 0,
  reporter: "list",
});
