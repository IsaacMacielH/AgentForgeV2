// AH-19: la franja de canales del Tablero, la ficha de canal de cada mensaje y los canales en
// Miembros, en la ventana real con fake-agent. Sin CAPTURAS=1 no escribe la captura del manual:
// así una ejecución normal no toca el manual.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { Entorno, newConversation, openConversation, say } from "../harness.js";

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
 * Pone la conversación en Anthill con el modelo claude:sonnet, como en las pruebas de AH-11 y AH-12.
 * La segunda conversación del mismo proyecto nace con los modelos de worker recordados del espacio, y
 * su casilla ya marcada: pulsarla la desmarcaría y el núcleo rechazaría la lista vacía. Solo se pulsa
 * si falta.
 */
async function modoAnthill(page) {
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  const casilla = page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]');
  if ((await casilla.getAttribute("data-checked")) !== "true") await casilla.click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  // El foco se queda dentro del panel (AH-10): Escape lo cierra, como haría quien acaba de elegir.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
  // Nada que el núcleo rechace: sin el aviso de error que salía en las capturas.
  await expect(page.getByTestId("toast")).toHaveCount(0);
}

/** Renombra la conversación que se está viendo: un título de verdad, en lugar del guion de fake-agent
 * que dejaría como título el primer mensaje en la barra lateral y en la cabecera. */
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

test("la franja de canales filtra el tablero y Miembros enseña los canales", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Una conversación en Anthill con claude:sonnet de modelo de worker. Otra con un enjambre sin
  //    canales: la franja no está y ningún mensaje lleva ficha de canal.
  await modoAnthill(page);
  // Su título de verdad: sin él, la barra lateral enseñaría el guion de fake-agent en las capturas.
  await renombrar(page, "Un enjambre sin canales");
  await say(page, 'orquesta [{"tool":"anthill","arguments":{"action":"add","name":"solo","brief":"calla"}}]');
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-message")).toHaveCount(1);
  await expect(page.getByTestId("anthill-channels")).toHaveCount(0);
  await expect(page.getByTestId("anthill-message-channel")).toHaveCount(0);

  // 2. Otra conversación: title, un canal ui con su tema y parser apuntado a él con encargo calla.
  //    Así el enjambre acaba en reposo y el tablero solo lleva el encargo, en ui.
  await newConversation(page);
  await modoAnthill(page);
  // También con su título de verdad: es la conversación que enseña la captura del manual.
  await renombrar(page, "Rediseñar la interfaz");
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-empty-state")).toBeVisible();
  const llamada = JSON.stringify([
    { tool: "anthill", arguments: { action: "title", title: "canales" } },
    { tool: "anthill", arguments: { action: "channel", op: "create", channel: "ui", topic: "la interfaz" } },
    { tool: "anthill", arguments: { action: "add", name: "parser", channels: ["ui"], brief: "calla" } },
  ]);
  await say(page, `orquesta ${llamada}`);

  // 3. La franja está, con Todo, #main y #ui; el elegido lleva aria-pressed. En Todo se ve el
  //    encargo, que lleva la ficha #ui.
  const franja = page.getByTestId("anthill-channels");
  await expect(franja).toBeVisible();
  await expect(franja.getByTestId("anthill-channel")).toHaveCount(3);
  await expect(franja.locator('[data-canal="*"]')).toHaveText("Todo");
  await expect(franja.locator('[data-canal="main"]')).toHaveText("#main");
  await expect(franja.locator('[data-canal="ui"]')).toHaveText("#ui");
  await expect(franja.locator('[data-canal="*"]')).toHaveAttribute("aria-pressed", "true");
  const mensajes = page.getByTestId("anthill-message");
  await expect(mensajes).toHaveCount(1);
  const encargo = mensajes.first();
  await expect(encargo).toContainText("calla");
  await expect(encargo.getByTestId("anthill-message-channel")).toHaveText("#ui");

  // 4. #ui elegido: el encargo se sigue viendo. #main: «Ningún mensaje con esos filtros», porque el
  //    encargo está en ui.
  await franja.locator('[data-canal="ui"]').click();
  await expect(franja.locator('[data-canal="ui"]')).toHaveAttribute("aria-pressed", "true");
  await expect(mensajes).toHaveCount(1);
  await franja.locator('[data-canal="main"]').click();
  await expect(mensajes).toHaveCount(0);
  await expect(page.getByTestId("anthill-panel")).toContainText("Ningún mensaje con esos filtros");

  // 5. La ficha del mensaje elige su canal, y «Quitar filtros» vuelve a Todo.
  await franja.locator('[data-canal="*"]').click();
  await expect(mensajes).toHaveCount(1);
  await encargo.getByTestId("anthill-message-channel").click();
  await expect(franja.locator('[data-canal="ui"]')).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("anthill-clear-filters").click();
  await expect(franja.locator('[data-canal="*"]')).toHaveAttribute("aria-pressed", "true");

  // Captura del Tablero con la franja, en Todo: el encargo y su ficha.
  mkdirSync(capturas, { recursive: true });
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-19-tablero-canales.png") });

  // 6. Con CAPTURAS=1, la captura para el manual: la ventana entera con la franja a la vista.
  await capturar(page, "22-canales");

  // 7. La pestaña Miembros: la fila de parser enseña sus canales; la del coordinador no lleva nada.
  await page.getByTestId("anthill-tabs-miembros").click();
  const parser = page.locator('[data-testid="anthill-member-row"][data-name="parser"]');
  await expect(parser).toBeVisible();
  await expect(parser.getByTestId("anthill-member-channels")).toHaveText("Canales: #ui");
  const coordinador = page.locator('[data-testid="anthill-member-row"][data-name="coordinator"]');
  await expect(coordinador).toBeVisible();
  await expect(coordinador.getByTestId("anthill-member-channels")).toHaveCount(0);

  // Captura de Miembros con los canales de parser.
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-19-miembros-canales.png") });

  // 8. Un canal archivado se queda en la franja, a media luz, y su tooltip lo explica.
  await page.getByTestId("anthill-tabs-tablero").click();
  await say(page, 'orquesta [{"tool":"anthill","arguments":{"action":"channel","op":"archive","channel":"ui"}}]');
  const archivado = franja.locator('[data-testid="anthill-channel"][data-canal="ui"]');
  await expect(archivado).toHaveClass(/opacity-50/);
  await archivado.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Archivado: se lee, pero no se publica");
});
