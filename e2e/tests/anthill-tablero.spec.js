// AH-11: el panel Anthill y su pestaña Tablero, en la ventana real con fake-agent.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { Entorno, newConversation, openConversation, say } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const capturas = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "docs",
  "plan",
  "anthill",
  "capturas-interfaz",
);

/** Lleva el divisor del lienzo a esa posición con el ratón, como lo llevaría una persona. */
async function sashTo(page, x) {
  const sash = page.getByTestId("panel-resize");
  const caja = await sash.boundingBox();
  await page.mouse.move(caja.x + caja.width / 2, caja.y + 150);
  await page.mouse.down();
  await page.mouse.move(x, caja.y + 150, { steps: 8 });
  await page.mouse.up();
}

/** Lo que se sale de su sitio en el panel: desbordes y solapes que una captura enseñaría a la vista. */
async function desbordes(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="anthill-panel"]');
    if (!panel) return ["no hay panel"];
    const rect = panel.getBoundingClientRect();
    const mal = [];
    if (panel.scrollWidth > panel.clientWidth + 1) mal.push("el panel se desborda en horizontal");
    for (const element of panel.querySelectorAll("*")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.right > rect.right + 1 || box.left < rect.left - 1) {
        mal.push(`${element.tagName.toLowerCase()} ${element.className}: fuera del panel`);
      }
    }
    return mal;
  });
}

test("el panel Anthill enseña el tablero del hormiguero y sus filtros", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Una conversación en Anthill con un modelo, y un hormiguero con título y un worker.
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  // Al marcar la casilla el foco cae en el cuerpo, y el panel solo atiende Escape desde dentro: se
  // cierra con un clic fuera, como haría quien acaba de elegir.
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();

  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"title","title":"prueba"}},{"tool":"anthill","arguments":{"action":"add","name":"uno","brief":"hola"}}]',
  );

  // 2. El panel: su cabecera y los dos mensajes del tablero.
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-header")).toContainText("prueba", { timeout: 30_000 });
  const mensajes = page.getByTestId("anthill-message");
  await expect(mensajes).toHaveCount(2, { timeout: 30_000 });
  const primero = mensajes.first();
  const segundo = mensajes.last();
  await expect(primero).toContainText("@coordinator");
  await expect(primero).toContainText("Encargo");
  await expect(primero).toContainText("→ @uno");
  await expect(primero).toContainText("#1");
  await expect(segundo).toContainText("@uno");
  await expect(segundo).toContainText("→ @coordinator");
  await expect(segundo).toContainText("#2");
  await expect(page.getByTestId("anthill-tabs-tablero")).toContainText("Tablero 2");
  await expect(page.getByTestId("anthill-tabs-miembros")).toContainText("Miembros 2");

  // Capturas del cierre: el panel a unos 360 px y a pantalla completa (el chat no baja de su cuarto,
  // así que es lo más ancho que puede quedar).
  mkdirSync(capturas, { recursive: true });
  const ventana = await page.evaluate(() => window.innerWidth);
  await sashTo(page, ventana - 368);
  let caja = await page.getByTestId("anthill-panel").boundingBox();
  if (caja && (caja.width < 340 || caja.width > 385)) {
    await sashTo(page, ventana - 368 + (360 - caja.width));
    caja = await page.getByTestId("anthill-panel").boundingBox();
  }
  console.log(`tablero a ${Math.round(caja?.width ?? 0)} px`);
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-11-tablero-360.png") });

  await sashTo(page, 100);
  caja = await page.getByTestId("anthill-panel").boundingBox();
  console.log(`tablero a ${Math.round(caja?.width ?? 0)} px de ${ventana}`);
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-11-tablero-ancho.png") });
  await sashTo(page, ventana / 2);

  // 3. El buscador deja uno, y «Quitar filtros» devuelve los dos.
  await page.getByTestId("anthill-search").fill("listo");
  await expect(mensajes).toHaveCount(1);
  await expect(mensajes.first()).toContainText("listo");
  await page.getByTestId("anthill-clear-filters").click();
  await expect(mensajes).toHaveCount(2);

  // 3b. Un #seq es un botón: lleva a su mensaje y lo resalta un momento.
  await say(page, 'orquesta [{"tool":"post_message","arguments":{"text":"mira el #1"}}]');
  const pastilla = page.locator('[data-goto-seq="1"]');
  await expect(pastilla).toHaveCount(1, { timeout: 30_000 });
  await pastilla.click();
  await expect(page.locator('[data-testid="anthill-message"][data-seq="1"]')).toHaveClass(/bg-secondary/);
  await page.waitForTimeout(1_600);
  await expect(page.locator('[data-testid="anthill-message"][data-seq="1"]')).not.toHaveClass(/bg-secondary/);

  // 4. En una conversación en Directo, el panel avisa de que no hay enjambre.
  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-empty-state")).toBeVisible();
  await expect(page.getByTestId("anthill-empty-state")).toContainText("No hay enjambre en esta conversación");
});
