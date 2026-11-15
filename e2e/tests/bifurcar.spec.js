// OC-67: bifurcar una conversación desde un mensaje.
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
const idle = (page) => expect(current(page)).toHaveAttribute("data-turn", "idle");

/** Escribe un mensaje y espera a que el turno termine. */
async function conversationDone(page, text) {
  await say(page, text);
  await expect(current(page)).toContainText(text);
  await idle(page);
}

test("una respuesta se sigue en otra conversación", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await conversationDone(page, "primero");
  await say(page, "segundo");
  await idle(page);
  await expect(page.getByTestId("transcript")).toContainText("segundo");
  await expect(page.getByTestId("turn-footer")).toHaveCount(2);

  const origTitle = await current(page).locator("span.min-w-0.flex-1.truncate").first().innerText();

  const firstFooter = page.getByTestId("turn-footer").first();
  await firstFooter.hover();
  await firstFooter.getByTestId("fork-here").click();

  await expect(page.getByTestId("fork-dialog")).toBeVisible();
  await page.getByTestId("fork-create").click();
  await expect(page.getByTestId("fork-dialog")).toBeHidden();

  // Se abre una conversación nueva cuyo transcript contiene «primero» y no «segundo»
  const transcript = page.getByTestId("transcript");
  await expect(transcript).toContainText("primero");
  await expect(transcript).not.toContainText("segundo");

  // Con fork-origin nombrando a la original
  const forkOrigin = page.getByTestId("fork-origin");
  await expect(forkOrigin).toBeVisible();
  await expect(forkOrigin).toContainText(origTitle);

  // La barra lateral muestra la marca de bifurcada
  await expect(page.getByTestId("fork-mark")).toBeVisible();

  // Pulsar ese enlace vuelve a la original, que conserva sus dos turnos
  await forkOrigin.locator("button").click();
  await expect(transcript).toContainText("primero");
  await expect(transcript).toContainText("segundo");
  await expect(page.getByTestId("turn-footer")).toHaveCount(2);
});

test("se puede cambiar de agente", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await conversationDone(page, "hola");

  const firstFooter = page.getByTestId("turn-footer").first();
  await firstFooter.hover();
  await firstFooter.getByTestId("fork-here").click();

  await expect(page.getByTestId("fork-dialog")).toBeVisible();
  await page.getByTestId("fork-agent").click();
  await page.getByTestId("fork-agent-codex").click();

  await page.getByTestId("fork-create").click();
  await expect(page.getByTestId("fork-dialog")).toBeHidden();

  // La píldora del selector de la nueva dice Codex
  await expect(page.getByTestId("agent-picker")).toContainText("Codex");
});
