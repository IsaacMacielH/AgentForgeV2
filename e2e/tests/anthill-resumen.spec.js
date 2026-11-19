// AH-20: el interruptor del narrador, la pestaña Resumen con la vista publicada y sus referencias,
// en la ventana real con fake-agent. Sin CAPTURAS=1 no escribe las capturas del manual: así una
// ejecución normal no toca el manual.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { Entorno, choose, newConversation, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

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
const manual = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "docs",
  "usuario",
  "capturas",
);

/**
 * Pone la conversación en Anthill con claude:sonnet y claude:opus de modelos de worker. Una
 * conversación nueva del mismo proyecto ya nace con los modelos recordados del espacio y sus casillas
 * marcadas: pulsarlas las desmarcaría. Solo se pulsa la que falte.
 */
async function modoAnthill(page) {
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  for (const key of ["claude:sonnet", "claude:opus"]) {
    const casilla = page.locator(`[data-testid="anthill-model"][data-key="${key}"]`);
    if ((await casilla.getAttribute("data-checked")) !== "true") await casilla.click();
  }
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  // El foco se queda dentro del panel (AH-10): Escape lo cierra, como haría quien acaba de elegir.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
}

/** Renombra la conversación que se está viendo: un título de verdad para las capturas, en lugar del
 * guion de fake-agent que dejaría como título el primer mensaje. */
async function renombrar(page, titulo) {
  const fila = page.locator('[data-testid="conversation-row"]').filter({
    has: page.locator('[data-testid="conversation"][aria-current="true"]'),
  });
  await fila.hover();
  await fila.getByTestId("conversation-options").click();
  await page.getByTestId("conversation-rename-menu-item").click();
  const campo = page.getByTestId("conversation-rename");
  await campo.fill(titulo);
  await campo.press("Enter");
  await expect(page.getByTestId("title")).toHaveText(titulo);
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

/** Guarda la ventana entera con ese nombre, si se pidió con CAPTURAS=1. */
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(manual, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(manual, `${nombre}.png`) });
}

/** Ningún aviso de error en pantalla: las capturas del manual no pueden enseñar un toast. */
async function sinAvisos(page) {
  await expect(page.getByTestId("toast")).toHaveCount(0);
}

test("el narrador enciende su resumen y la pestaña lo pinta, con sus saltos al Tablero", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Anthill con dos modelos de worker y el narrador encendido, con su modelo elegido.
  await modoAnthill(page);
  await page.getByTestId("work-mode").click();
  const interruptor = page.getByTestId("anthill-narrator-switch");
  await expect(interruptor).toBeVisible();
  await expect(interruptor).toHaveAttribute("aria-checked", "false");
  await interruptor.click();
  await expect(interruptor).toHaveAttribute("aria-checked", "true");
  // Encendido toma el primero marcado; el Select elige otro.
  await expect(page.getByTestId("anthill-narrator-model")).toHaveAttribute("data-value", "claude:sonnet");
  await choose(page, "anthill-narrator-model", "claude:opus");
  await expect(page.getByTestId("anthill-narrator-model")).toHaveAttribute("data-value", "claude:opus");
  // Captura del selector con el interruptor encendido y su modelo. El selector es más alto de lo que
  // cabe: se desplaza por dentro hasta el grupo, para que el interruptor salga entero.
  await sinAvisos(page);
  mkdirSync(capturas, { recursive: true });
  await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="work-mode-panel"]');
    const grupo = document.querySelector('[data-testid="anthill-narrator-switch"]')?.closest("section");
    if (panel && grupo) {
      const top = grupo.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
      panel.scrollTop = Math.max(0, top - 120);
    }
  });
  await page.waitForTimeout(300);
  await page.getByTestId("work-mode-panel").screenshot({ path: join(capturas, "ah-20-selector-narrador.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();

  // Su título de verdad: sin él, la barra lateral enseñaría el guion de fake-agent en las capturas.
  await renombrar(page, "Ajustar la ventana principal");

  // 2. El enjambre: title y add de parser con encargo calla. El narrador arranca solo al terminar
  //    el turno del coordinador y publica su vista; la pestaña Resumen aparece con ella.
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-empty-state")).toBeVisible();
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"title","title":"Prueba del resumen"}},{"tool":"anthill","arguments":{"action":"add","name":"parser","brief":"calla"}}]',
  );
  await expect(page.getByTestId("anthill-tabs-resumen")).toBeVisible();

  // 3. La pestaña Resumen existe y va la primera, sin contador.
  const cajaResumen = await page.getByTestId("anthill-tabs-resumen").boundingBox();
  const cajaTablero = await page.getByTestId("anthill-tabs-tablero").boundingBox();
  expect(cajaResumen.x).toBeLessThan(cajaTablero.x);
  await expect(page.getByTestId("anthill-tabs-resumen")).toHaveText("Resumen");
  await page.getByTestId("anthill-tabs-resumen").click();

  // Su contenido, el de la vista fija de fake-agent: la línea de estado, el objetivo, la atención,
  // el hito, el riesgo y el tramo con su responsable. Nada desactualizado: va al día.
  const resumen = page.getByTestId("anthill-resumen");
  await expect(resumen).toBeVisible();
  await expect(page.getByTestId("anthill-resumen-status")).toHaveText(/Leyó hasta el #1 · hace .+/);
  await expect(page.getByTestId("anthill-resumen-stale")).toHaveCount(0);
  await expect(resumen).toContainText("Prueba");
  await expect(resumen).toContainText("lo que pidió el usuario");
  await expect(resumen).toContainText("Vista de prueba");
  const atencion = page.getByTestId("anthill-resumen-attention");
  await expect(atencion).toHaveCount(1);
  await expect(atencion).toContainText("Aviso");
  await expect(atencion).toContainText("Baja");
  await expect(atencion).toContainText("Aviso de prueba");
  await expect(atencion).toContainText("para verlo pintado");
  const hilo = page.getByTestId("anthill-resumen-hilo");
  await expect(hilo).toContainText("Primer hilo");
  await expect(hilo).toContainText("Activo");
  await expect(hilo).toContainText("hacer la prueba");
  const tramo = page.getByTestId("anthill-resumen-tramo");
  await expect(tramo).toHaveCount(1);
  await expect(tramo).toContainText("Tramo de prueba");
  await expect(tramo).toContainText("Activo");
  await expect(tramo).toContainText("@parser");
  await expect(tramo).toContainText("publicó su encargo");
  await expect(resumen).toContainText("Hito de prueba");
  await expect(resumen).toContainText("Riesgo de prueba");

  // 4. Pulsar el #1 de una referencia: la pestaña cambia a Tablero y el mensaje queda resaltado.
  const uno = page.getByTestId("anthill-resumen-ref").filter({ hasText: "#1" }).first();
  await uno.click();
  await expect(page.getByTestId("anthill-tabs-tablero")).toHaveAttribute("aria-selected", "true");
  const mensaje = page.locator('[data-testid="anthill-message"][data-seq="1"]');
  await expect(mensaje).toBeVisible();
  await expect(mensaje).toHaveClass(/bg-secondary/);
  await expect(page.getByTestId("anthill-resumen")).toHaveCount(0);

  // 5. El hilo del narrador se lee como el de cualquier worker: sus llamadas con su etiqueta y es de
  //    solo lectura. Vuelve luego al coordinador.
  const filaNarrador = page.getByTestId("conversation").filter({ hasText: "Anthill · narrator" });
  await expect(filaNarrador).toHaveCount(1);
  await filaNarrador.click();
  const hiloNarrador = page.getByTestId("transcript");
  await expect(page.getByTestId("anthill-worker-thread")).toContainText("Worker @narrator del enjambre");
  await expect(hiloNarrador).toContainText("Vista publicada.");
  await expect(hiloNarrador.getByTestId("anthill-call").first()).toContainText("Leyó el tablero");
  await expect(hiloNarrador.getByTestId("anthill-call").filter({ hasText: "Publicó el resumen" }).first()).toBeVisible();
  await expect(page.getByTestId("composer-input")).toHaveCount(0);
  await page.getByTestId("conversation").filter({ hasText: "Ajustar la ventana principal" }).first().click();

  // El enjambre en reposo y la pestaña Resumen de nuevo: las capturas, sin avisos ni desbordes.
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await page.getByTestId("anthill-tabs-resumen").click();
  await expect(page.getByTestId("anthill-header")).toContainText("0 trabajando · 2 esperando");
  await sinAvisos(page);
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-20-resumen.png") });
  await capturar(page, "23-resumen");

  // 6. Sin encender el interruptor no hay narrador ni pestaña Resumen. La conversación nueva del
  //    mismo proyecto nace con el narrador recordado: se apaga antes de crear el enjambre.
  await newConversation(page);
  await modoAnthill(page);
  await page.getByTestId("work-mode").click();
  const recordado = page.getByTestId("anthill-narrator-switch");
  await expect(recordado).toHaveAttribute("aria-checked", "true");
  await recordado.click();
  await expect(recordado).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-empty-state")).toBeVisible();
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"title","title":"sin narrador"}},{"tool":"anthill","arguments":{"action":"add","name":"parser","brief":"calla"}}]',
  );
  await expect(page.getByTestId("anthill-tabs-tablero")).toBeVisible();
  await expect(page.getByTestId("anthill-tabs-resumen")).toHaveCount(0);
  // Sin narrador, el panel es el de antes: sus tres pestañas.
  await expect(page.getByTestId("anthill-tabs").locator('[role="tab"]')).toHaveCount(3);
  await sinAvisos(page);
});
