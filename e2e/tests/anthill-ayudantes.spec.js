// AH-17: un worker añade a su ayudante por guion y la pestaña Miembros lo cuelga de él, sangrado.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("un worker añade a su ayudante por guion y Miembros lo cuelga de él", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Una conversación en Anthill con un modelo de worker.
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();

  // 2. El encargo del worker lleva un guion que añade a su ayudante; el ayudante, con «calla»,
  //    termina sin publicar. Así el enjambre acaba en reposo: los dos esperando en el tablero.
  const guionAyudante = JSON.stringify([
    { tool: "anthill", arguments: { action: "add", name: "ayudante", brief: "calla" } },
  ]);
  const encargoParser = `guion ${guionAyudante}`;
  const llamada = JSON.stringify([
    { tool: "anthill", arguments: { action: "add", name: "parser", brief: encargoParser } },
  ]);
  await say(page, `orquesta ${llamada}`);

  // 3. La pestaña Miembros: el ayudante va debajo de su worker, en la sección del estado de él.
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await page.getByTestId("anthill-tabs-miembros").click();
  const espera = page.getByTestId("anthill-section-espera");
  const parser = espera.locator('[data-testid="anthill-member-row"][data-name="parser"]');
  const ayudante = espera.locator('[data-testid="anthill-member-row"][data-name="ayudante"]');
  await expect(parser).toBeVisible({ timeout: 30_000 });
  await expect(ayudante).toBeVisible({ timeout: 30_000 });
  await expect(parser).toHaveAttribute("data-state", "esperando");
  await expect(ayudante).toHaveAttribute("data-state", "esperando");
  // La fila del ayudante dice quién lo añadió y su encargo.
  await expect(ayudante).toHaveAttribute("data-added-by", "parser");
  await expect(ayudante).toContainText("calla");

  // 4. Sangrado: la fila del ayudante nace más a la derecha y más abajo que la de su worker.
  const cajaParser = await parser.boundingBox();
  const cajaAyudante = await ayudante.boundingBox();
  expect(cajaAyudante.x).toBeGreaterThan(cajaParser.x);
  expect(cajaAyudante.y).toBeGreaterThan(cajaParser.y);

  // 5. El número de la pestaña cuenta a todos: coordinador, worker y ayudante.
  await expect(page.getByTestId("anthill-tabs-miembros")).toContainText("Miembros 3");

  // 6. Pulsar la fila del ayudante abre su conversación, como la de cualquier worker.
  await ayudante.click();
  await expect(page.getByTestId("title")).toContainText("Anthill · ayudante", { timeout: 30_000 });
});
