// H10-10: elegir en Ajustes dónde se ejecuta cada CLI. Con fake-agent y sin sondeo: las CLIs reales
// las comprueba e2e/donde-real.mjs.
import { expect as base, test } from "@playwright/test";
import { choose, Entorno, openSettings } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

// AG-5 (4.5): el lugar es un desplegable en píldora (`Select`), con su valor en `data-value`.
const lugar = (page, id) => page.getByTestId(`provider-place-${id}`);
/** Los textos de sus opciones: abre el menú, los lee y lo cierra. */
async function opciones(page, id) {
  await lugar(page, id).click();
  const filas = page.getByRole("menu").locator('[role="menuitemradio"]');
  await filas.first().waitFor();
  const textos = await filas.evaluateAll((items) => items.map((item) => ({ texto: item.dataset.label, id: item.dataset.testid })));
  await page.keyboard.press("Escape");
  return textos;
}

test("Ajustes deja elegir dónde se ejecuta cada CLI, y Agy solo en Windows", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "proveedores");
  await expect(lugar(page, "codex")).toHaveAttribute("data-value", "automatico");
  const textos = (await opciones(page, "codex")).map((opcion) => opcion.texto);
  expect(textos).toEqual(expect.arrayContaining(["Automático", "Windows (PowerShell)"]));

  await choose(page, "provider-place-codex", "windows");
  await expect(lugar(page, "codex")).toHaveAttribute("data-value", "windows");
  // Lo que eligió queda en el núcleo: al cerrar y volver a Ajustes, sigue ahí.
  await page.getByTestId("close-settings").click();
  await openSettings(page, "proveedores");
  await expect(lugar(page, "codex")).toHaveAttribute("data-value", "windows");

  const agy = page.locator('[data-testid="provider-detail"][data-provider="agy"]');
  await expect(agy).toContainText("Solo en Windows.");
  expect((await opciones(page, "agy")).filter((opcion) => opcion.id.startsWith("provider-place-agy-wsl:"))).toHaveLength(0);
});
