// OC-03: la cola de mensajes en la ventana. Con un turno en curso, lo que se envía queda en una franja
// sobre el compositor; desde ella se quita o se devuelve al campo, y al terminar el turno se entrega.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, say, startSlowTurn } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("lo escrito durante un turno queda en cola y se entrega al terminar", async () => {
  // El turno de «slow» dura un minuto: hay que esperar a que acabe entero.
  test.setTimeout(180_000);
  const { page } = await entorno.open();
  await openConversation(page);
  await startSlowTurn(page, entorno);

  // El botón de detener sigue ahí mientras se escribe, y a su lado el de poner en cola.
  await page.getByTestId("composer-input").fill("despues");
  await expect(page.getByTestId("stop")).toBeVisible();
  await expect(page.getByTestId("queue")).toBeVisible();
  await page.getByTestId("composer-input").press("Enter");

  const item = page.getByTestId("queued-item");
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("despues");
  await expect(page.getByTestId("composer-input")).toHaveValue("");

  // Al terminar el turno, el núcleo lo entrega: la franja desaparece y el mensaje está en el hilo.
  await expect(page.getByTestId("queued-strip")).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByTestId("message-user").filter({ hasText: "despues" })).toHaveCount(1);
});

test("un mensaje en cola se puede quitar", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await startSlowTurn(page, entorno);

  await say(page, "quitar esto");
  await expect(page.getByTestId("queued-item")).toContainText("quitar esto");
  await page.getByTestId("queued-remove").click();
  await expect(page.getByTestId("queued-strip")).toHaveCount(0);
  // El turno sigue en curso.
  await expect(page.getByTestId("stop")).toBeVisible();
});

test("editar devuelve el texto al campo", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await startSlowTurn(page, entorno);

  await say(page, "corregir");
  await expect(page.getByTestId("queued-item")).toContainText("corregir");
  await expect(page.getByTestId("composer-input")).toHaveValue("");
  await page.getByTestId("queued-edit").click();
  await expect(page.getByTestId("queued-strip")).toHaveCount(0);
  await expect(page.getByTestId("composer-input")).toHaveValue("corregir");
});
