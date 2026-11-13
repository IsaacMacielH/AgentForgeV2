// OC-17: el plan del agente se ve como una franja plegable sobre el compositor.
import { expect as base, test } from "@playwright/test";
import { chooseMode, Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

/** Escribe un mensaje y espera a que el turno termine con la respuesta de fake-agent. */
async function sayDone(page, text, reply) {
  await say(page, text);
  await expect(page.getByTestId("transcript")).toContainText(reply);
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

test("el plan del agente se ve sobre el compositor", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // fake-agent escribe su plan con TodoWrite: con Acceso total no pide permiso.
  await chooseMode(page, "acceso_total");
  await page.getByTestId("full-access-confirm").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "acceso_total");

  await sayDone(page, "plan", "Listo.");
  const strip = page.getByTestId("plan-strip");
  await expect(strip).toBeVisible();
  const toggle = page.getByTestId("plan-toggle");
  await expect(toggle).toContainText("1 de 2");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const steps = page.getByTestId("plan-step");
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toHaveAttribute("data-state", "hecho");
  await expect(steps.nth(1)).toHaveAttribute("data-state", "en_curso");

  // Un turno sin plan: la franja se va.
  await sayDone(page, "hola", "Recibí: hola");
  await expect(strip).toBeHidden();
});
