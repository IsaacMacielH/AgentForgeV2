// OC-58: con la asistencia activa, el modelo auxiliar escribe un resumen y una sugerencia tras el turno.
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

test("tras el turno aparecen el resumen y la sugerencia, y esta rellena el compositor", async () => {
  const { page } = await entorno.open();

  // Elige Claude como modelo auxiliar y enciende assist-toggle
  await openSettings(page, "proveedores");
  await choose(page, "aux-agent", "claude");
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "claude");
  const toggle = page.getByTestId("assist-toggle");
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  // Abre la conversación y envía el mensaje con FAKE-RESPUESTA
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.fill('Arregla el login\nFAKE-RESPUESTA: {"resumen":"Hecho el cambio","sugerencia":"Ejecuta los tests"}');
  await page.getByTestId("send").click();

  // Aparece recap con "Hecho el cambio"
  const recap = page.getByTestId("recap");
  await expect(recap).toBeVisible();
  await expect(recap).toContainText("Hecho el cambio");

  // Aparece suggestion con "Ejecuta los tests"
  const suggestion = page.getByTestId("suggestion");
  await expect(suggestion).toBeVisible();
  await expect(suggestion).toContainText("Ejecuta los tests");

  // Al pulsarla, composer-input vale "Ejecuta los tests" y no se ha enviado nada
  await suggestion.getByRole("button", { name: "Usar esta sugerencia" }).click();
  await expect(input).toHaveValue("Ejecuta los tests");

  // La conversación sigue en reposo (no se ha enviado nada)
  const current = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(current).toHaveAttribute("data-turn", "idle");
});
