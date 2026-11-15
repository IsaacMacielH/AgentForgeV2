// OC-45: modelo de reserva en Ajustes y en el selector de agente.
import { expect as base, test } from "@playwright/test";
import { choose, Entorno, openConversation, openSettings, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("la reserva se elige y se ve en el selector", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await openSettings(page, "proveedores");
  await choose(page, "fallback-agent", "codex");
  await expect(page.getByTestId("fallback-agent")).toHaveAttribute("data-value", "codex");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await page.getByTestId("agent-picker").click();
  await expect(page.getByTestId("agent-panel")).toBeVisible();

  const codexRow = page.locator('[data-testid="model-row"][data-provider="codex"]').first();
  await expect(codexRow.getByTestId("fallback-badge")).toBeVisible();
  await expect(codexRow.getByTestId("fallback-badge")).toHaveText("Reserva");
});

test("un límite de uso pasa el turno a la reserva", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await expect(page.getByTestId("agent-name")).toHaveText("Claude");

  await openSettings(page, "proveedores");
  await choose(page, "fallback-agent", "codex");
  await expect(page.getByTestId("fallback-agent")).toHaveAttribute("data-value", "codex");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await say(page, "usage-limit");

  const turn = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(turn).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });
  await expect(page.getByText("llegó a su límite de uso")).toBeVisible();
  await expect(page.getByTestId("agent-name")).toContainText("Codex");
});
