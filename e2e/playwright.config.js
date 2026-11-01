import { defineConfig } from "@playwright/test";

// Una ventana real cada vez: sin paralelismo, y con carpeta y pipe propios en cada test.
export default defineConfig({
  testDir: "tests",
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  reporter: [["line"], ["json", { outputFile: "test-results/resultados.json" }]],
});
