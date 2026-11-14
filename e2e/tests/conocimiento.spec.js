// OC-34: el panel «Proyecto» del lienzo, con las notas, los todos y los planes del proyecto, contra la ventana real
// con fake-agent. La palabra `anota` hace que fake-agent escriba «Nota del agente» por la herramienta de OC-33.
import { expect as base, test } from "@playwright/test";
import { Entorno, newConversation, openConversation, openSettings, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const panel = (page) => page.getByTestId("knowledge-panel");
const items = (page) => panel(page).getByTestId("knowledge-item");
const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

/** Escribe un mensaje y espera a que el turno termine. */
async function sayDone(page, text) {
  await say(page, text);
  await expect(turn(page)).toContainText(text.slice(0, 10));
  await expect(turn(page)).toHaveAttribute("data-turn", "idle");
}

async function openPanel(page) {
  await page.getByTestId("open-knowledge").click();
  await expect(panel(page)).toBeVisible();
}

async function add(page, title) {
  const field = panel(page).getByTestId("knowledge-add");
  await field.fill(title);
  await field.press("Enter");
  await expect(field).toHaveValue("");
}

test("una nota se crea, se edita y sobrevive a cerrar el panel", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openPanel(page);
  await expect(page.locator('[data-testid="panel-tab"][data-kind="knowledge"]')).toContainText("Proyecto");
  await expect(panel(page).getByTestId("knowledge-empty")).toBeVisible();

  await add(page, "Decisión");
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first()).toContainText("Decisión");
  await expect(items(page).first()).toContainText("Tú");
  await expect(panel(page).getByTestId("knowledge-tabs-nota")).toContainText("Notas 1");

  // Se abre en el propio panel, se escribe y se vuelve.
  await items(page).first().getByTestId("knowledge-item-title").click();
  await expect(panel(page).getByTestId("knowledge-title")).toHaveValue("Decisión");
  const text = panel(page).getByTestId("knowledge-text");
  await text.fill("Elegimos **SQLite** para guardarlas.\n\nMás detalles.");
  // Ver pinta el Markdown.
  await panel(page).getByTestId("knowledge-mode-ver").click();
  await expect(panel(page).getByTestId("knowledge-view").locator("strong")).toHaveText("SQLite");
  await panel(page).getByTestId("knowledge-mode-editar").click();
  // Se guarda sola, sin aviso de que cambió por fuera.
  await page.waitForTimeout(1_500);
  await expect(panel(page).getByTestId("knowledge-stale")).toHaveCount(0);
  await panel(page).getByTestId("knowledge-back").click();
  await expect(items(page).first().getByTestId("knowledge-preview")).toHaveText("Elegimos SQLite para guardarlas.");

  // Cerrar el panel y volver a abrirlo.
  await page.locator('[data-testid="panel-tab"][data-kind="knowledge"]').hover();
  await page.locator('[data-testid="panel-close"]').first().click();
  await expect(panel(page)).toHaveCount(0);
  await openPanel(page);
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first().getByTestId("knowledge-preview")).toHaveText("Elegimos SQLite para guardarlas.");
});

test("un todo se marca y se envía a la conversación", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openPanel(page);
  await panel(page).getByTestId("knowledge-tabs-todo").click();
  await add(page, "Probar el login");
  await expect(items(page)).toHaveCount(1);
  const todo = items(page).first();
  const check = todo.getByTestId("knowledge-check");
  await expect(check).not.toBeChecked();

  await check.click();
  await expect(check).toBeChecked();
  await expect(todo).toHaveAttribute("data-done", "true");
  await check.click();
  await expect(check).not.toBeChecked();
  await expect(todo).toHaveAttribute("data-done", "false");

  await todo.getByTestId("knowledge-more").click();
  await page.getByTestId("knowledge-send").click();
  await expect(page.getByTestId("composer-input")).toHaveValue(/Probar el login/);
});

test("lo que anota un agente aparece solo", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openPanel(page);
  await expect(panel(page).getByTestId("knowledge-empty")).toBeVisible();

  await sayDone(page, "anota");
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first()).toContainText("Nota del agente");
  await expect(items(page).first().getByTestId("knowledge-preview")).toHaveText("hecha por fake-agent");
});

test("el interruptor de Ajustes apaga la herramienta", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openPanel(page);
  await add(page, "Mía");
  await expect(items(page)).toHaveCount(1);

  await openSettings(page, "permisos");
  const tool = page.getByTestId("knowledge-tool");
  await expect(tool).toHaveAttribute("aria-checked", "true");
  await tool.click();
  await expect(tool).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await sayDone(page, "anota");
  await openPanel(page);
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first()).toContainText("Mía");
  await expect(panel(page)).not.toContainText("Nota del agente");
});
