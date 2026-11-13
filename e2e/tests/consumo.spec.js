// OC-09: la píldora del consumo en el compositor y su detalle. `fake-agent` informa de 12 tokens de entrada y
// 5 de salida por turno, sin ventana de contexto: la píldora enseña los tokens y el detalle, lo sumado.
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

/** Escribe un mensaje y espera a que el turno termine: `fake-agent` responde «Turno N. …». */
async function sayDone(page, text, turn) {
  await say(page, text);
  await expect(page.getByTestId("transcript")).toContainText(`Turno ${turn}`);
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

/** Abre el detalle del consumo. */
async function openDetail(page) {
  await page.getByTestId("usage-meter").click();
  await expect(page.getByTestId("usage-panel")).toBeVisible();
}

test("sin turnos no hay indicador", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await expect(page.getByTestId("usage-meter")).toHaveCount(0);
});

test("tras un turno, el indicador dice lo consumido", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "hola", 1);

  await expect(page.getByTestId("usage-meter")).toBeVisible();
  await openDetail(page);
  await expect(page.getByTestId("usage-in")).toContainText("12");
  await expect(page.getByTestId("usage-out")).toContainText("5");
  await expect(page.getByTestId("usage-turns")).toContainText("1");
});

test("dos turnos se suman", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "hola", 1);
  await expect(page.getByTestId("usage-meter")).toBeVisible();
  await sayDone(page, "otra vez", 2);

  await openDetail(page);
  await expect(page.getByTestId("usage-in")).toContainText("24");
  await expect(page.getByTestId("usage-turns")).toContainText("2");
});
