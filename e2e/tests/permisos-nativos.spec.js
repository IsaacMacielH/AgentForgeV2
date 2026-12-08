// Los preajustes nativos de PP-02, contra la ventana real con fake-agent.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, say, chooseMode, modeOptions } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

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
  if (await page.getByTestId("effort").isVisible()) await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

async function orquestar(page) {
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-orquestar").click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "orquestar");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
}

test("Claude ofrece sus preajustes y Shift+Tab rota sin entrar en Bypass permissions", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const modo = page.getByTestId("mode-select");
  await expect(modo).toHaveText("Manual");
  await expect(modo).toHaveAttribute("data-preset", "manual");
  expect(await modeOptions(page)).toEqual([
    "Plan",
    "Manual",
    "Accept edits",
    "Auto",
    "Bypass permissions",
  ]);

  const input = page.getByTestId("composer-input");
  await input.fill("");
  for (const preset of ["accept_edits", "plan", "auto", "manual"]) {
    await input.press("Shift+Tab");
    await expect(modo).toHaveAttribute("data-preset", preset);
    await expect(modo).not.toHaveAttribute("data-value", "acceso_total");
    await expect(page.getByTestId("full-access-dialog")).toHaveCount(0);
  }
});

test("OpenCode separa agente y permisos, y Tab alterna Build y Plan", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await elegir(page, "opencode");
  const modo = page.getByTestId("mode-select");
  await expect(modo).toHaveText("Build · Ask");
  await expect(modo).toHaveAttribute("data-preset", "ask");

  await modo.click();
  const menu = page.getByRole("menu", { name: "Modo de permisos" });
  await expect(menu.locator('[role="presentation"]')).toHaveText(["Agente", "Permisos"]);
  await page.getByTestId("mode-select-agent-plan").click();
  await expect(modo).toHaveText("Plan");
  await expect(modo).toHaveAttribute("data-preset", "plan");

  await modo.click();
  for (const categoria of ["preguntar", "aceptar_ediciones", "acceso_total"]) {
    await expect(page.getByTestId(`mode-select-${categoria}`)).toBeDisabled();
  }
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  const input = page.getByTestId("composer-input");
  await input.fill("");
  await input.press("Tab");
  await expect(modo).toHaveAttribute("data-preset", "ask");
  await expect(modo).toHaveText("Build · Ask");
  await input.press("Tab");
  await expect(modo).toHaveAttribute("data-preset", "plan");
  await expect(modo).toHaveText("Plan");
});

test("Agy ofrece sus dos preajustes y avisa al orquestar en Plan", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await elegir(page, "agy");
  expect(await modeOptions(page)).toEqual(["Plan (solo por prompt)", "Turbo (Bypass)"]);

  await chooseMode(page, "solo_lectura");
  await orquestar(page);
  await expect(page.getByTestId("plan-coordination-warning")).toBeVisible();
  await expect(page.getByTestId("plan-coordination-fix")).toHaveText("Cambiar a Turbo (Bypass)");
  await expect(page.getByTestId("plan-coordination-notice")).toContainText(
    "Agy no pregunta antes de actuar",
  );
});

test("Orquestar en Plan de Claude ofrece volver a Manual y oculta el aviso", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await chooseMode(page, "solo_lectura");
  await orquestar(page);
  await expect(page.getByTestId("plan-coordination-warning")).toBeVisible();
  await page.getByTestId("plan-coordination-fix").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-preset", "manual");
  await expect(page.getByTestId("plan-coordination-warning")).toHaveCount(0);
});
