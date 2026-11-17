// AH-10: el modo Anthill, sus modelos de worker y la orden /anthill, en la ventana real con fake-agent.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("Anthill se elige en la forma de trabajo, marca sus modelos y /anthill enciende el enjambre", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Anthill se elige en el mismo botón de siempre: aparece el selector, sin ningún modelo marcado.
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  await expect(page.getByTestId("anthill-picker")).toBeVisible();
  await expect(page.getByTestId("anthill-empty")).toHaveText("Marca al menos un modelo para los workers");
  // Mientras no haya ninguno, la forma no cambia.
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "directo");
  await expect(page.getByTestId("work-mode")).toContainText("Directo");

  // 2. Al marcar el primero, la conversación pasa a Anthill y el botón lo dice.
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  await expect(page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]')).toHaveAttribute(
    "data-checked",
    "true",
  );
  await expect(page.getByTestId("anthill-default")).toHaveText("Por defecto");
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  await expect(page.getByTestId("work-mode")).toContainText("Anthill · 1 modelo");

  // 3. De vuelta a Directo, «/» ofrece /anthill y al enviarlo la conversación vuelve a Anthill.
  await page.getByTestId("work-mode-directo").click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "directo");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();

  await page.getByTestId("composer-input").fill("/");
  await expect(page.getByTestId("inline-picker")).toBeVisible();
  await page.locator('[data-testid="inline-option"]', { hasText: "anthill" }).click();
  await expect(page.getByTestId("composer-input")).toHaveValue("/anthill ");
  await page.getByTestId("composer-input").pressSequentially("context");
  await page.getByTestId("composer-input").press("Enter");
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  await expect(page.getByTestId("work-mode")).toContainText("Anthill · 1 modelo");
  // `fake-agent` repite el contexto que recibió, y ya es el del coordinador.
  await expect(page.getByTestId("transcript")).toContainText("la conversación está en Anthill");
});

// El foco no se pierde al marcar un modelo: Escape cierra el panel sin reenfocar nada antes.
const focoEnPanel = () => document.activeElement?.closest('[data-testid="work-mode-panel"]') !== null;

test("marcar modelos de worker deja el foco en el panel y Escape lo cierra devolviendo el foco al botón", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();

  // Marcar el primero: la conversación pasa a Anthill y el foco sigue en la casilla.
  const sonnet = page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]');
  await sonnet.click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  await expect(sonnet).toBeFocused();

  // Marcar un segundo, y usarlo por defecto: el botón se vuelve «Por defecto» y el foco no cae al body.
  const opus = page.locator('[data-testid="anthill-model"][data-key="claude:opus"]');
  await opus.click();
  await expect(opus).toHaveAttribute("data-checked", "true");
  await expect(opus).toBeFocused();
  await opus.locator("xpath=ancestor::li").getByTestId("anthill-make-default").click();
  await expect(opus.locator("xpath=ancestor::li").getByTestId("anthill-default")).toBeVisible();
  expect(await page.evaluate(focoEnPanel)).toBe(true);

  // Desmarcar el que era por defecto.
  await opus.click();
  await expect(opus).toHaveAttribute("data-checked", "false");
  await expect(opus).toBeFocused();

  // Escape, sin reenfocar: cierra el panel y el foco vuelve al botón de la forma de trabajo.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
  await expect(page.getByTestId("work-mode")).toBeFocused();
});

test("el panel de Orquestar también conserva el foco al marcar un modelo y Escape lo cierra", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-orquestar").click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "orquestar");

  // Apagar y encender un rol, y marcar un modelo del rol de Claude.
  const rol = page.locator('[data-testid="team-role"][data-role="general-claude"]');
  await rol.getByTestId("team-role-toggle").click();
  await expect(rol.getByTestId("team-role-toggle")).not.toBeChecked();
  expect(await page.evaluate(focoEnPanel)).toBe(true);
  await rol.getByTestId("team-role-toggle").click();
  await expect(rol.getByTestId("team-role-toggle")).toBeChecked();
  expect(await page.evaluate(focoEnPanel)).toBe(true);
  await rol.getByTestId("team-role-models").click();
  const modelo = rol.locator('[data-testid="team-model"][data-model="sonnet"]');
  await modelo.click();
  await expect(modelo).toBeChecked();
  await expect(modelo).toBeFocused();

  // Escape, sin reenfocar.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
  await expect(page.getByTestId("work-mode")).toBeFocused();
});
