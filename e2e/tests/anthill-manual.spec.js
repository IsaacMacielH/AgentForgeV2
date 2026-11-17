// AH-14: las capturas del manual de Anthill (docs/usuario/anthill.md), con la ventana real y fake-agent.
// Sin CAPTURAS=1 la prueba solo recorre el camino y no escribe nada: así una ejecución normal no toca el manual.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const capturas = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "usuario", "capturas");

/** Guarda la ventana entera con ese nombre, si se pidió con CAPTURAS=1. */
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(capturas, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(capturas, `${nombre}.png`) });
}

test("el recorrido del manual: las tres formas, los workers, el hilo, el Tablero y Miembros", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 17. El botón de la forma de trabajo con las tres formas.
  await page.getByTestId("work-mode").click();
  await expect(page.getByTestId("work-mode-directo")).toBeVisible();
  await expect(page.getByTestId("work-mode-orquestar")).toBeVisible();
  await expect(page.getByTestId("work-mode-anthill")).toBeVisible();
  await capturar(page, "17-tres-formas");

  // 18. Anthill elegido, con dos modelos de worker marcados.
  await page.getByTestId("work-mode-anthill").click();
  await expect(page.getByTestId("anthill-picker")).toBeVisible();
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  const otro = page.locator('[data-testid="anthill-model"]:not([data-key="claude:sonnet"])').first();
  await otro.click();
  await expect(page.getByTestId("work-mode")).toContainText("Anthill · 2 modelos");
  await capturar(page, "18-workers-de-anthill");

  // Un clic fuera cierra el selector, como haría quien acaba de elegir.
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();

  // 19. El hilo del coordinador: dos workers; lint publica enseguida y parser sigue trabajando.
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"title","title":"Pasar los módulos a TypeScript"}},{"tool":"anthill","arguments":{"action":"add","name":"parser","brief":"calla espera 90000"}},{"tool":"anthill","arguments":{"action":"add","name":"lint","brief":"Pasa el linter al módulo de cuentas"}}]',
  );
  const hilo = page.getByTestId("transcript");
  await expect(hilo.getByTestId("anthill-call")).toHaveCount(3);
  await expect(hilo.getByTestId("anthill-running")).toHaveText("1 worker trabajando");
  await expect(page.getByTestId("conversation").filter({ hasText: "Anthill · lint" })).toHaveCount(1);
  await expect(page.getByTestId("conversation").filter({ hasText: "Anthill · parser" })).toHaveCount(1);
  await capturar(page, "19-anthill-hilo");

  // 20. La pestaña Tablero, con los encargos y lo que publicó lint.
  await hilo.getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-panel")).toBeVisible();
  await expect(page.getByTestId("anthill-message")).toHaveCount(3);
  await capturar(page, "20-anthill-tablero");

  // 21. La pestaña Miembros: parser activo y lint en espera.
  await page.getByTestId("anthill-tabs-miembros").click();
  await expect(page.getByTestId("anthill-miembros")).toBeVisible();
  await expect(
    page.locator('[data-testid="anthill-member-row"][data-name="parser"]'),
  ).toHaveAttribute("data-state", "trabajando");
  await capturar(page, "21-anthill-miembros");
});
