// OC-28: el botón de la diana convierte el próximo mensaje en objetivo; una franja sobre el compositor dice su
// estado y deja pausar, reanudar, editar y quitar. fake-agent hace de auditor (OC-27): con la línea
// `FAKE-CUMPLIDO-TRAS: N` en el objetivo, lo da por cumplido tras N continuaciones.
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

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

/** Elige Claude como modelo auxiliar y cierra Ajustes. */
async function chooseClaude(page) {
  await openSettings(page, "proveedores");
  await choose(page, "aux-agent", "claude");
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "claude");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);
}

/** Arma el objetivo y envía un mensaje de dos líneas. */
async function sendGoal(page, first, second) {
  const arm = page.getByTestId("goal-arm");
  await arm.click();
  await expect(arm).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("goal-armed-hint")).toBeVisible();
  const input = page.getByTestId("composer-input");
  await input.fill(first);
  await input.press("Shift+Enter");
  await input.pressSequentially(second);
  await input.press("Enter");
  // Enviar desarma siempre.
  await expect(arm).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("goal-armed-hint")).toHaveCount(0);
  await expect(page.getByTestId("goal-strip")).toBeVisible();
}

test("sin modelo auxiliar el botón está apagado", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const arm = page.getByTestId("goal-arm");
  await expect(arm).toBeDisabled();
  await expect(arm).toHaveAccessibleName("Los objetivos necesitan un modelo auxiliar (Ajustes → Proveedores)");
});

test("un mensaje armado se convierte en objetivo y se cumple", async () => {
  const { page } = await entorno.open();
  await chooseClaude(page);
  await openConversation(page);
  await expect(page.getByTestId("goal-arm")).toBeEnabled();
  await sendGoal(page, "Deja el informe listo", "FAKE-CUMPLIDO-TRAS: 1");

  await expect(page.getByTestId("goal-state")).toHaveText("Cumplido", { timeout: 60_000 });
  await expect(page.getByTestId("goal-strip")).toHaveAttribute("data-state", "cumplido");
  // La primera respuesta y la de la continuación.
  const transcript = page.getByTestId("transcript");
  await expect(transcript).toContainText("Turno 1. Recibí");
  await expect(transcript).toContainText("Turno 2. Recibí");
  await expect(page.getByTestId("turn-footer")).toHaveCount(2);
  await expect(transcript).not.toContainText("Turno 3.");
  // La barra lateral lo marca.
  await expect(current(page).getByTestId("goal-mark")).toHaveAccessibleName("Objetivo: Cumplido");
});

test("pausar y reanudar", async () => {
  const { page } = await entorno.open();
  await chooseClaude(page);
  await openConversation(page);
  await sendGoal(page, "slow", "FAKE-CUMPLIDO-TRAS: 5");
  await expect(page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });
  await expect(page.getByTestId("goal-state")).toHaveText("En marcha");

  await page.getByTestId("goal-pause").click();
  await expect(page.getByTestId("goal-state")).toHaveText("Pausado");
  await expect(page.getByTestId("goal-pause")).toHaveCount(0);
  // Pausar detiene el turno; se espera a que acabe para que su final no se cruce con reanudar.
  await expect(current(page)).not.toHaveAttribute("data-turn", "running");
  await expect(page.getByTestId("goal-state")).toHaveText("Pausado");

  await page.getByTestId("goal-resume").click();
  await expect(page.getByTestId("goal-state")).toHaveText(/^(En marcha|Evaluando…)$/);
  await expect(page.getByTestId("goal-resume")).toHaveCount(0);
  await expect(page.getByTestId("goal-pause")).toBeVisible();
});

test("quitar", async () => {
  const { page } = await entorno.open();
  await chooseClaude(page);
  await openConversation(page);
  await sendGoal(page, "Deja el informe listo", "FAKE-CUMPLIDO-TRAS: 0");
  await expect(page.getByTestId("goal-state")).toHaveText("Cumplido", { timeout: 60_000 });
  await expect(current(page).getByTestId("goal-mark")).toHaveCount(1);

  await page.getByTestId("goal-edit").click();
  const dialog = page.getByTestId("goal-dialog");
  await expect(dialog).toBeVisible();
  // Cumplido: se mira, no se guarda.
  await expect(page.getByTestId("goal-save")).toHaveCount(0);
  await expect(page.getByTestId("goal-text")).toHaveJSProperty("readOnly", true);
  await page.getByTestId("goal-remove").click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("goal-strip")).toHaveCount(0);
  await expect(current(page).getByTestId("goal-mark")).toHaveCount(0);
});
