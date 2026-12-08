// Los criterios de H5 (docs/roadmap/h5.md), contra la ventana real, con fake-agent en cada dialecto.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, openSettings, requestClose, say, target, waitDead, chooseMode, openRoots } from "../harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const MANIFIESTOS = resolve(AQUI, "../../crates/af-core-host/tests/manifiestos");

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

/** Con sondeo: cada CLI es `fake-agent`, y lo que se quiera cambiar para el test. */
function conSondeo(extra = {}) {
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => {
    const env = { ...base(port), ...extra };
    delete env.AF_NO_DISCOVERY;
    return env;
  };
}

const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const idle = (page) => expect(turn(page)).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });
async function sayDone(page, text) {
  await say(page, text);
  await expect(turn(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await idle(page);
}
const card = (page) => page.getByTestId("approval-card");
const lastAnswer = (page) => page.getByTestId("part-text").last();

async function abrirSelector(page) {
  if ((await page.getByTestId("agent-picker").getAttribute("aria-expanded")) !== "true") {
    await page.getByTestId("agent-picker").click();
  }
  await expect(page.getByTestId("agent-panel")).toBeVisible();
}

async function elegir(page, proveedor, modelo = "") {
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill(proveedor);
  await page
    .locator(`[data-testid="model-row"][data-provider="${proveedor}"][data-model="${modelo}"]`)
    .click();
  // Un modelo con niveles de esfuerzo deja el panel abierto para elegirlo.
  if (await page.getByTestId("effort").isVisible()) await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

async function modeRows(page) {
  await page.getByTestId("mode-select").click();
  const menu = page.getByRole("menu", { name: "Modo de permisos" });
  await menu.waitFor();
  const rows = await menu
    .locator('[role="menuitemradio"]')
    .evaluateAll((items) => items.map((item) => item.dataset.testid));
  await page.keyboard.press("Escape");
  return rows;
}

test("se conversa con cada CLI y el compositor lleva su nombre", async () => {
  const ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);
  await expect(page.getByTestId("agent-name")).toHaveText("Claude");

  for (const [id, nombre] of [
    ["codex", "Codex"],
    ["opencode", "OpenCode"],
    ["agy", "Agy"],
  ]) {
    await elegir(page, id);
    await expect(page.getByTestId("agent-name")).toHaveText(nombre);
    await expect(page.getByTestId("composer-input")).toHaveAttribute(
      "placeholder",
      `Escribe a ${nombre}`,
    );
    await sayDone(page, `hola ${id}`);
    await expect(page.getByText(`Turno 1: hola ${id}`)).toBeVisible();
  }
});

test("cambiar de CLI con la conversación empezada lo dice", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "hola");
  await elegir(page, "codex");
  await expect(page.getByText("Ahora con Codex. Empieza sin el historial")).toBeVisible();
});

test("una tarjeta de Codex lleva su nombre y escribe al permitir", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await elegir(page, "codex");
  await say(page, "edit uno.txt");
  await expect(card(page)).toBeVisible();
  await expect(page.getByTestId("approval-summary")).toContainText("Codex quiere escribir");
  expect(existsSync(join(entorno.carpeta, "uno.txt"))).toBe(false);
  await page.getByTestId("approval-allow").click();
  await idle(page);
  expect(existsSync(join(entorno.carpeta, "uno.txt"))).toBe(true);
});

test("una ruta en el mensaje llega a OpenCode sin tarjeta", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await elegir(page, "opencode");
  const otra = join(entorno.dir, "otra");
  mkdirSync(otra);
  const destino = join(otra, "x.txt");
  await sayDone(page, `outside ${destino}`);
  await expect(card(page)).toBeHidden();
  expect(existsSync(destino)).toBe(true);
  await openRoots(page);
  await expect(page.getByTestId("root-chip")).toHaveCount(2);
});

test("Agy lleva su aviso siempre, sin tarjetas y sin los modos que no tiene", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await expect(page.getByTestId("agent-warning")).toHaveCount(0);
  await elegir(page, "agy");
  await expect(page.getByTestId("agent-warning")).toContainText("no pregunta antes de actuar");
  expect(await modeRows(page)).not.toContain("mode-select-automatico");
  await sayDone(page, "edit uno.txt");
  await expect(card(page)).toBeHidden();
  expect(existsSync(join(entorno.carpeta, "uno.txt"))).toBe(true);
  await expect(page.getByTestId("agent-warning")).toBeVisible();
});

test("solo se ofrecen los modos de la CLI, y un modo sin barrera lo dice", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  expect(await modeRows(page)).toContain("mode-select-automatico");
  await chooseMode(page, "automatico");
  await elegir(page, "opencode");
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "aceptar_ediciones");
  await expect(page.getByText("no tiene ese modo: la conversación pasa a Allow edits")).toBeVisible();
  expect(await modeRows(page)).not.toContain("mode-select-automatico");
  await elegir(page, "codex");
  await chooseMode(page, "aceptar_ediciones");
  await expect(page.getByTestId("mode-warning")).toContainText("no impidió escribir fuera");
});

test("la cobertura de Ajustes sale de los manifiestos", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("open-settings").click();
  const celda = (id, modo) => page.getByTestId(`coverage-${id}-${modo}`);
  await expect(celda("claude", "preguntar")).toHaveText("manual con tarjetas");
  await expect(celda("codex", "preguntar")).toHaveText("workspace-write, untrusted");
  await expect(celda("codex", "automatico")).toHaveText("workspace-write, on-request, auto_review: sin barrera en Windows");
  await expect(celda("opencode", "aceptar_ediciones")).toHaveText("edit: allow, resto ask");
  await expect(celda("agy", "preguntar")).toHaveText("No pregunta");
  await expect(page.getByTestId("coverage-label-claude-preguntar")).toHaveText("Manual (Preguntar)");
});

test("con sondeo: estado, modelos, límites y lo que hay que ejecutar", async () => {
  conSondeo({ FAKE_AGENT_LOGGED_OUT: "1", AF_AGY: "C:\\no\\existe\\agy.exe" });
  const { page } = await entorno.open();
  await openConversation(page);
  await abrirSelector(page);
  const estado = (id) =>
    page.locator(`[data-testid="provider-row"][data-provider="${id}"] [data-testid="provider-state"]`);
  await page.getByTestId("agent-search").fill("codex");
  await expect(estado("codex")).toHaveText("Sin sesión", { timeout: 20_000 });
  await page.getByTestId("agent-search").fill("agy");
  await expect(estado("agy")).toHaveText("Sin instalar", { timeout: 20_000 });
  await expect(page.locator('[data-testid="model-row"][data-provider="agy"]')).toHaveCount(0);
  await page.getByTestId("agent-search").fill("");
  await page.keyboard.press("Escape");

  await elegir(page, "codex");
  await expect(page.getByTestId("provider-notice")).toContainText("codex login");
});

test("con sondeo: los modelos se leen de la CLI y se elige uno", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await openConversation(page);
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("Modelo falso");
  const fila = page.locator('[data-testid="model-row"][data-provider="codex"][data-model="modelo-falso"]');
  await expect(fila).toBeVisible({ timeout: 20_000 });
  await fila.click();
  await expect(page.getByTestId("agent-model")).toHaveText("Modelo falso");
  await abrirSelector(page);
  await expect(page.getByTestId("agent-limits")).toContainText("5 horas: 25 %");
  await expect(page.getByTestId("agent-origin")).toHaveText("Modelos leídos de la CLI");
  await page.keyboard.press("Escape");
  await sayDone(page, "args");
  await expect(lastAnswer(page)).toContainText("modelo-falso");
});

test("con sondeo: el esfuerzo se elige con el modelo, llega a la CLI y sobrevive a reiniciar", async () => {
  conSondeo();
  let ventana = await entorno.open();
  let { page } = ventana;
  await openConversation(page);
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("Modelo falso");
  const fila = page.locator('[data-testid="model-row"][data-provider="codex"][data-model="modelo-falso"]');
  await expect(fila).toBeVisible({ timeout: 20_000 });
  await fila.click();
  // El panel sigue abierto, con el foco en el nivel: Auto, que dice cuál usa Codex.
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await expect(page.getByTestId("effort-auto")).toBeFocused();
  await expect(page.getByTestId("effort-auto")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("effort-hint")).toHaveText("Auto usa el nivel de Codex: Medio.");
  await expect(page.locator('[data-testid^="effort-"][role="radio"]')).toHaveText(["Auto", "Bajo", "Medio", "Alto"]);
  await page.getByTestId("effort-high").click();
  await expect(page.getByTestId("effort-high")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("agent-effort")).toHaveText("Alto");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();
  await sayDone(page, "args");
  await expect(lastAnswer(page)).toContainText('"turnEffort":"high"');

  // Un modelo sin niveles no ofrece esfuerzo, y el elegido vuelve a Auto.
  await elegir(page, "codex", "otro-falso");
  await expect(page.getByTestId("agent-effort")).toHaveCount(0);
  await abrirSelector(page);
  await expect(page.getByTestId("effort")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("Modelo falso");
  await fila.click();
  await page.getByTestId("effort-low").click();
  await expect(page.getByTestId("agent-effort")).toHaveText("Bajo");
  await page.keyboard.press("Escape");

  await requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});
  ventana = await entorno.open();
  ({ page } = ventana);
  await openConversation(page);
  await expect(page.getByTestId("agent-model")).toHaveText("Modelo falso");
  await expect(page.getByTestId("agent-effort")).toHaveText("Bajo");
});

test("con sondeo: el esfuerzo de OpenCode se elige con el modelo y llega a la CLI", async () => {
  conSondeo();
  const ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("falso/uno");
  const fila = page.locator(
    '[data-testid="model-row"][data-provider="opencode"][data-model="falso/uno"]',
  );
  await expect(fila).toBeVisible({ timeout: 20_000 });
  await fila.click();
  // OpenCode no dice cuál usa por defecto, pero sí sus niveles.
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await expect(page.getByTestId("effort-auto")).toBeFocused();
  await expect(page.getByTestId("effort-hint")).toHaveText("Auto usa el nivel de OpenCode.");
  await expect(page.locator('[data-testid^="effort-"][role="radio"]')).toHaveText([
    "Auto",
    "Bajo",
    "Medio",
    "Alto",
  ]);
  await page.getByTestId("effort-high").click();
  await expect(page.getByTestId("agent-effort")).toHaveText("Alto");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();
  await sayDone(page, "args");
  await expect(lastAnswer(page)).toContainText('"effort":"high"');

  // Otro modelo de OpenCode ofrece otros niveles.
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("falso/dos");
  await page
    .locator('[data-testid="model-row"][data-provider="opencode"][data-model="falso/dos"]')
    .click();
  await expect(page.locator('[data-testid^="effort-"][role="radio"]')).toHaveText([
    "Auto",
    "Bajo",
    "Máximo",
  ]);
  await page.keyboard.press("Escape");
});

test("los presets, los favoritos y lo último elegido sobreviven a reiniciar", async () => {
  conSondeo();
  let ventana = await entorno.open();
  let { page } = ventana;
  await openConversation(page);
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("Otro falso");
  const fila = page.locator('[data-testid="model-row"][data-model="otro-falso"]');
  await expect(fila).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("model-favorite").click();
  await expect(page.getByTestId("model-favorite")).toHaveAttribute("aria-pressed", "true");
  await fila.click();
  await abrirSelector(page);
  await page.getByTestId("preset-name").fill("Rápido");
  await page.getByTestId("preset-save").click();
  await page.getByTestId("agent-search").fill("Rápido");
  await expect(page.getByTestId("preset-row")).toBeVisible();
  await page.getByTestId("agent-search").fill("");
  await page.keyboard.press("Escape");
  await elegir(page, "opencode");

  // El preset vuelve a Codex con ese modelo en un solo clic.
  await abrirSelector(page);
  await page.locator('[data-testid="preset-row"][data-name="Rápido"]').click();
  await expect(page.getByTestId("agent-name")).toHaveText("Codex");
  await expect(page.getByTestId("agent-model")).toHaveText("Otro falso");

  await requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});
  ventana = await entorno.open();
  ({ page } = ventana);
  await openConversation(page);
  await expect(page.getByTestId("agent-name")).toHaveText("Codex");
  await expect(page.getByTestId("agent-model")).toHaveText("Otro falso");
  await abrirSelector(page);
  await expect(page.locator('[data-testid="preset-row"][data-name="Rápido"]')).toBeVisible();
  await page.locator('[data-testid="preset-remove"]').click();
  await expect(page.locator('[data-testid="preset-row"]')).toHaveCount(0);
});

test("un proveedor nuevo funciona con solo su manifiesto", async () => {
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => ({
    ...base(port),
    AF_PROVIDERS_DIR: MANIFIESTOS,
    AF_AGENTE_DE_PRUEBA: join(target(entorno.perfil), "fake-agent.exe"),
  });
  const { page } = await entorno.open();
  await openConversation(page);
  await elegir(page, "agente-de-prueba");
  await expect(page.getByTestId("agent-name")).toHaveText("Agente de prueba");
  await sayDone(page, "hola");
  await expect(page.getByText("Turno 1: hola")).toBeVisible();
  await say(page, "edit uno.txt");
  await expect(page.getByTestId("approval-summary")).toContainText("Agente de prueba quiere escribir");
  writeFileSync(join(entorno.dir, "marca.txt"), "hecho");
});

test("con sondeo: la clave de Openference se guarda cifrada, se usa, sobrevive a reiniciar y se quita", async () => {
  conSondeo();
  let ventana = await entorno.open();
  let { page } = ventana;
  await openSettings(page, "proveedores");
  const form = () => page.locator('[data-testid="api-key"][data-provider="openference"]');
  const fila = () => page.locator('[data-testid="provider-detail"][data-provider="openference"]');
  await expect(form()).toHaveAttribute("data-saved", "false");
  await expect(fila()).toContainText("Sin sesión", { timeout: 20_000 });
  await expect(fila()).toContainText("Falta tu clave de API de Openference");
  // Las CLIs no piden clave.
  await expect(page.locator('[data-testid="api-key"][data-provider="codex"]')).toHaveCount(0);

  const input = form().getByTestId("api-key-input");
  await expect(input).toHaveAttribute("type", "password");
  await expect(form().getByTestId("api-key-save")).toBeDisabled();
  await input.fill("sk-e2e-secreta-77");
  await form().getByTestId("api-key-save").click();
  await expect(form()).toHaveAttribute("data-saved", "true");
  await expect(input).toHaveValue("");
  await expect(fila()).toContainText("Disponible", { timeout: 20_000 });
  expect(await page.content()).not.toContain("sk-e2e-secreta-77");
  await page.getByTestId("close-settings").click();

  // Con la clave, Openference se elige y responde (aquí, fake-agent por ACP).
  await openConversation(page);
  await elegir(page, "openference");
  await sayDone(page, "hola");
  await expect(lastAnswer(page)).toContainText("hola");

  await requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});
  ventana = await entorno.open();
  ({ page } = ventana);
  await openSettings(page, "proveedores");
  await expect(form()).toHaveAttribute("data-saved", "true");
  await form().getByTestId("api-key-remove").click();
  await expect(form()).toHaveAttribute("data-saved", "false");
  await expect(fila()).toContainText("Sin sesión", { timeout: 20_000 });
});
