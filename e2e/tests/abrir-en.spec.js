// OC-54: abrir la carpeta de la conversación o un archivo en el Explorador o en un editor.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  delete process.env.AF_E2E_OPEN_LOG;
  entorno.dispose();
});

test("la carpeta se abre en el Explorador y en un editor", async () => {
  const logFile = join(entorno.dir, "abrir.log");
  process.env.AF_E2E_OPEN_LOG = logFile;

  const { page } = await entorno.open();
  await openConversation(page);

  // Abrir en el Explorador
  await page.getByTestId("open-in").click();
  await page.getByRole("menuitem", { name: "Explorador de archivos" }).click();

  const carpeta = entorno.carpeta.replace(/\//g, "\\");
  await expect
    .poll(() => (existsSync(logFile) ? readFileSync(logFile, "utf-8") : ""))
    .toContain(`explorer.exe\t${carpeta}`);

  // Abrir en VS Code
  await page.getByTestId("open-in").click();
  await page.getByRole("menuitem", { name: "VS Code" }).click();

  await expect
    .poll(() => (existsSync(logFile) ? readFileSync(logFile, "utf-8") : ""))
    .toContain(`code\t${carpeta}`);
});

test("un archivo abierto en el visor se abre en el Explorador y en un editor", async () => {
  const logFile = join(entorno.dir, "abrir.log");
  process.env.AF_E2E_OPEN_LOG = logFile;

  writeFileSync(join(entorno.carpeta, "notas.md"), "primera linea\nsegunda linea\n");

  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-files").click();
  await page.locator('[data-testid="file-entry"][data-name="notas.md"]').click();
  await expect(page.getByTestId("open-file-in")).toBeVisible();

  // Abrir en el Explorador
  await page.getByTestId("open-file-in").click();
  await page.getByRole("menuitem", { name: "Explorador de archivos" }).click();

  const archivo = join(entorno.carpeta, "notas.md").replace(/\//g, "\\");
  await expect
    .poll(() => (existsSync(logFile) ? readFileSync(logFile, "utf-8") : ""))
    .toContain(`explorer.exe\t/select,${archivo}`);

  // Abrir en VS Code
  await page.getByTestId("open-file-in").click();
  await page.getByRole("menuitem", { name: "VS Code" }).click();

  await expect
    .poll(() => (existsSync(logFile) ? readFileSync(logFile, "utf-8") : ""))
    .toContain(`code\t${archivo}`);
});
