// OC-14: el modelo auxiliar se elige y se prueba en Ajustes, y pone título a las conversaciones nuevas.
import { expect as base, test } from "@playwright/test";
import { choose, Entorno, openConversation, openSettings } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const rows = (page) => page.getByTestId("conversation-row");
const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

/** Elige Claude como modelo auxiliar y cierra Ajustes. */
async function chooseClaude(page) {
  await openSettings(page, "proveedores");
  await choose(page, "aux-agent", "claude");
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "claude");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);
}

/** Abre el menú de opciones de la conversación que muestra ese texto. */
async function options(page, title) {
  const row = rows(page).filter({ hasText: title });
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await expect(page.getByRole("menu", { name: "Opciones de la conversación" })).toBeVisible();
}

test("el modelo auxiliar se elige y se prueba", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "proveedores");
  const group = page.getByTestId("aux-model");
  await expect(group).toBeVisible();
  await expect(group).toContainText("Gasta de tu cuota");
  // Sin elegir ninguno, ni modelo ni prueba.
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("aux-model-select")).toBeDisabled();
  await expect(page.getByTestId("aux-test")).toBeDisabled();

  // Agy no se ofrece.
  await page.getByTestId("aux-agent").click();
  await expect(page.getByTestId("aux-agent-agy")).toHaveCount(0);
  await page.getByTestId("aux-agent-claude").click();
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "claude");
  await expect(page.getByTestId("aux-model-select")).toBeEnabled();

  await page.getByTestId("aux-test").click();
  const result = page.getByTestId("aux-test-result");
  await expect(result).toContainText("Respondió:");
  await expect(result).not.toHaveText("Respondió: ");

  // Se puede quitar.
  await choose(page, "aux-agent", "");
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("aux-test")).toBeDisabled();
});

test("una conversación nueva recibe su título", async () => {
  const { page } = await entorno.open();
  await chooseClaude(page);
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.fill("Arregla el login, que falla");
  await input.press("Shift+Enter");
  await input.pressSequentially("FAKE-RESPUESTA: Título de prueba");
  await input.press("Enter");
  await expect(current(page)).toContainText("Título de prueba");
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  // Con modelo auxiliar, el menú ofrece volver a pedirlo.
  await options(page, "Título de prueba");
  await expect(page.getByTestId("generate-title")).toBeVisible();
});

test("sin modelo auxiliar no hay Generar título", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.fill("hola");
  await input.press("Enter");
  await expect(current(page)).toContainText("hola");
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  await options(page, "hola");
  await expect(page.getByTestId("conversation-rename-menu-item")).toBeVisible();
  await expect(page.getByTestId("generate-title")).toHaveCount(0);
});
