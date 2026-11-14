// OC-21: el buscador (Ctrl + K) encuentra conversaciones por el texto de sus mensajes.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const palette = (page) => page.getByTestId("search-palette");
const messageResults = (page) => page.getByTestId("search-message-result");
const heading = (page) => page.getByTestId("search-messages-heading");

/** Escribe un mensaje y espera a que el turno termine. */
async function sayDone(page, text) {
  await say(page, text);
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

test("una conversación se encuentra por lo que se dijo", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "primera linea");
  await expect(current(page)).toContainText("primera linea");
  await sayDone(page, "aqui va zanahoria");
  // Otra conversación abierta, para ver que Enter lleva a la buena.
  await page.getByTestId("project-new").click({ force: true });
  await expect(current(page)).toContainText("Nueva conversación");
  await sayDone(page, "Otra cosa distinta");
  await expect(current(page)).toContainText("Otra cosa");

  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await page.getByTestId("search-input").fill("zanahoria");
  await expect(heading(page)).toHaveText("En los mensajes");
  await expect(messageResults(page)).toHaveCount(1);
  const row = messageResults(page).first();
  await expect(row).toContainText("primera linea");
  await expect(row.getByTestId("search-message-fragment")).toContainText("zanahoria");
  await expect(row.locator("mark")).toHaveText("zanahoria");
  // Ningún título coincide: la fila de los mensajes es la activa.
  await expect(page.getByTestId("search-result")).toHaveCount(0);
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("search-input")).toHaveAttribute("aria-activedescendant", await row.getAttribute("id"));

  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(current(page)).toContainText("primera linea");
});

test("con dos letras no se pregunta", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "aqui va zanahoria");

  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await page.getByTestId("search-input").fill("za");
  // Más que la espera de 200 ms: si se preguntara, el rótulo ya habría salido.
  await page.waitForTimeout(600);
  await expect(heading(page)).toHaveCount(0);
  await expect(messageResults(page)).toHaveCount(0);
});
