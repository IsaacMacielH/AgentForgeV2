// OC-55: un mensaje que empieza por ! se ejecuta en una terminal del proyecto y no se envía al agente.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const pantalla = (page, id) => page.evaluate((terminal) => window.__afTerminalText(terminal), id);

test("un mensaje con ! va a la terminal y no al agente", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.fill("!echo hola-shell");
  await expect(page.getByTestId("shell-hint")).toBeVisible();
  await input.press("Enter");

  const terminal = page.getByTestId("terminal");
  await expect(terminal).toBeVisible();
  const id = await terminal.getAttribute("data-terminal");
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain("hola-shell");
  await expect(page.getByTestId("transcript")).toHaveCount(0);
  await expect(input).toHaveValue("");
});

test("el segundo comando reutiliza la terminal", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.fill("!echo uno");
  await input.press("Enter");

  const terminal = page.getByTestId("terminal");
  await expect(terminal).toHaveCount(1);
  const id = await terminal.getAttribute("data-terminal");
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain("uno");

  await input.fill("!echo dos");
  await input.press("Enter");
  await expect(page.getByTestId("terminal")).toHaveCount(1);
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain("dos");
});
