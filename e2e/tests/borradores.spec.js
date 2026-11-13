// OC-01: borradores e historial del compositor. Lo escrito sin enviar se queda en su conversación,
// y ↑ y ↓ recuperan los mensajes enviados desde esta ventana.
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

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

test("el borrador se queda en su conversación", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("composer-input").fill("a medias");

  // Otra conversación, en la misma carpeta: su campo empieza vacío.
  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toHaveValue("");

  // De vuelta a la primera por la barra lateral, el texto sigue ahí.
  await page.locator('#sidebar [data-testid="conversation"]:not([aria-current="true"])').first().click();
  await expect(page.getByTestId("composer-input")).toHaveValue("a medias");
});

test("la flecha arriba recupera lo enviado", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "primero");
  await expect(current(page)).toContainText("primero");
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  const input = page.getByTestId("composer-input");
  await expect(input).toHaveValue("");
  await input.focus();
  await input.press("ArrowUp");
  await expect(input).toHaveValue("primero");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("");
});
