// H10-12: empezar una conversación nueva dentro de un proyecto, sin volver a elegir carpeta.
import { expect as base, test } from "@playwright/test";
import { Entorno, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const conversations = (page) => page.getByTestId("conversation");
const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const idle = (page) => expect(current(page)).toHaveAttribute("data-turn", "idle");

/** Escribe un mensaje y espera a que el turno termine. */
async function sayDone(page, text) {
  await say(page, text);
  await expect(current(page)).not.toContainText("Nueva conversación");
  await idle(page);
}

test("el «+» del proyecto abre una conversación en él, y «Nueva conversación» deja elegir proyecto", async () => {
  const { page } = await entorno.open();

  // Sin proyectos, solo queda elegir una carpeta: se abre directamente.
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await sayDone(page, "hola");
  await expect(conversations(page)).toHaveCount(1);

  // El «+» está en la barra lateral, junto al proyecto, y no abre ningún selector de carpetas.
  const plus = page.getByTestId("project-new");
  await expect(plus).toHaveAttribute("aria-label", /Nueva conversación en proyecto/);
  await page.getByRole("heading", { name: "proyecto" }).hover();
  await expect(plus).toBeVisible();
  await plus.click();
  await expect(conversations(page)).toHaveCount(2);
  await expect(current(page)).toContainText("Nueva conversación");
  await expect(page.getByTestId("composer-input")).toBeVisible();

  // Pulsarlo otra vez no apila conversaciones vacías: vuelve a la que está en blanco.
  await plus.click({ force: true });
  await expect(conversations(page)).toHaveCount(2);

  // Con proyectos conocidos, «Nueva conversación» ofrece elegir uno (o volver).
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("project-choice")).toHaveCount(1);
  await expect(page.getByTestId("project-choice")).toContainText("proyecto");
  await expect(page.getByTestId("open-folder")).toBeVisible();
  await page.getByTestId("new-cancel").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();

  // Con la conversación en uso, el «+» sí crea una nueva.
  await sayDone(page, "segundo");
  await plus.click({ force: true });
  await expect(conversations(page)).toHaveCount(3);
  await expect(current(page)).toContainText("Nueva conversación");

  // Elegir el proyecto desde la pantalla de nueva conversación: reutiliza la que sigue en blanco.
  await page.getByTestId("new-conversation").click();
  await page.getByTestId("project-choice").click();
  await expect(conversations(page)).toHaveCount(3);
  await expect(current(page)).toContainText("Nueva conversación");
});
