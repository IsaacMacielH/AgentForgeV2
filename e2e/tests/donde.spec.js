// H10-10: elegir en Ajustes dónde se ejecuta cada CLI. Con fake-agent y sin sondeo: las CLIs reales
// las comprueba e2e/donde-real.mjs.
import { expect as base, test } from "@playwright/test";
import { Entorno } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const lugar = (page, id) => page.locator(`[data-testid="provider-place"][data-provider="${id}"]`);

test("Ajustes deja elegir dónde se ejecuta cada CLI, y Agy solo en Windows", async () => {
  const { page } = await entorno.open();
  await page.getByTestId("open-settings").click();
  await expect(lugar(page, "codex")).toHaveValue("automatico");
  await expect(lugar(page, "codex").locator("option")).toContainText(["Automático", "Windows (PowerShell)"]);

  await lugar(page, "codex").selectOption("windows");
  await expect(lugar(page, "codex")).toHaveValue("windows");
  // Lo que eligió queda en el núcleo: al cerrar y volver a Ajustes, sigue ahí.
  await page.getByTestId("close-settings").click();
  await page.getByTestId("open-settings").click();
  await expect(lugar(page, "codex")).toHaveValue("windows");

  const agy = page.locator('[data-testid="provider-detail"][data-provider="agy"]');
  await expect(agy).toContainText("Solo en Windows.");
  await expect(lugar(page, "agy").locator('option[value^="wsl:"]')).toHaveCount(0);
});
