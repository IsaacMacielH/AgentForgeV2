// Los criterios de H3 (docs/roadmap/h3.md), contra la ventana real, con fake-agent y el puente real.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  Entorno,
  corePid,
  expectNoProcesses,
  forceKill,
  newConversation,
  openConversation,
  requestClose,
  say,
  waitDead,
  chooseMode,
} from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const turn = (page) => page.getByTestId("conversation").first();
const idle = (page) =>
  expect(turn(page)).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });
const card = (page) => page.getByTestId("approval-card");
const file = (name) => join(entorno.carpeta, name);

/** Envía y espera a que el turno termine: justo al enviar, aún no consta como en curso. */
async function sayDone(page, text) {
  const listo = page.getByTestId("transcript").getByText("Listo.");
  const antes = await listo.count();
  await say(page, text);
  await expect(listo).toHaveCount(antes + 1, { timeout: 30_000 });
  await idle(page);
}

async function closeEverything(ventana) {
  await idle(ventana.page);
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
}

async function addRule(page, efecto, kind, value) {
  await page.getByTestId("open-settings").click();
  await page.getByTestId("grant-effect").selectOption(efecto);
  await page.getByTestId("grant-kind").selectOption(kind);
  await page.getByTestId("grant-value").fill(value);
  await page.getByTestId("grant-add").click();
  await expect(page.getByTestId("grant-row").last()).toContainText(value);
  await page.getByTestId("close-settings").click();
}

test("en Preguntar, una edición muestra la tarjeta y solo escribe al permitir", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await expect(ventana.page.getByTestId("mode-select")).toHaveAttribute("data-value", "preguntar");
  await say(ventana.page, "edit uno.txt");
  await expect(card(ventana.page)).toBeVisible();
  await expect(ventana.page.getByTestId("approval-summary")).toHaveText("Claude quiere escribir uno.txt");
  await expect(ventana.page.getByTestId("approval-reason")).toContainText("modo Preguntar");
  await expect(ventana.page.getByTestId("approval-preview")).toContainText("hola");
  await expect(turn(ventana.page)).toHaveAttribute("data-waiting", "true");
  expect(existsSync(file("uno.txt"))).toBe(false);

  await ventana.page.getByTestId("approval-allow").click();
  await expect(card(ventana.page)).toBeHidden();
  await idle(ventana.page);
  expect(existsSync(file("uno.txt"))).toBe(true);
  await expect(ventana.page.getByTestId("transcript")).toContainText(
    "Permitido: Claude quiere escribir uno.txt",
  );
  await closeEverything(ventana);
});

test("Enter en el compositor nunca permite", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit uno.txt");
  await expect(card(ventana.page)).toBeVisible();
  await ventana.page.getByTestId("composer-input").press("Enter");
  await ventana.page.keyboard.press("Enter");
  await new Promise((done) => setTimeout(done, 500));
  await expect(card(ventana.page)).toBeVisible();
  expect(existsSync(file("uno.txt"))).toBe(false);
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("«esta conversación» evita repetirla, y solo en ella", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit uno.txt");
  await ventana.page.getByTestId("approval-remember").click();
  await ventana.page.getByTestId("approval-remember-conversation").click();
  await expect(ventana.page.getByTestId("transcript").getByText("Listo.")).toHaveCount(1);
  await idle(ventana.page);
  await sayDone(ventana.page, "edit dos.txt");
  expect(existsSync(file("dos.txt"))).toBe(true);
  await expect(card(ventana.page)).toBeHidden();

  await newConversation(ventana.page);
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await say(ventana.page, "edit tres.txt");
  await expect(card(ventana.page)).toBeVisible();
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("«siempre» sobrevive a reiniciar, y se puede quitar en Ajustes", async () => {
  let ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit uno.txt");
  await ventana.page.getByTestId("approval-remember").click();
  await ventana.page.getByTestId("approval-remember-always").click();
  await expect(ventana.page.getByTestId("transcript").getByText("Listo.")).toHaveCount(1);
  await closeEverything(ventana);

  ventana = await entorno.open();
  await expect(ventana.page.getByTestId("transcript").getByText("Listo.")).toHaveCount(1);
  await sayDone(ventana.page, "edit dos.txt");
  expect(existsSync(file("dos.txt"))).toBe(true);

  await ventana.page.getByTestId("open-settings").click();
  await expect(ventana.page.getByTestId("grant-row")).toContainText("Siempre");
  await ventana.page.getByTestId("grant-remove").click();
  await expect(ventana.page.getByTestId("grants-empty")).toBeVisible();
  await ventana.page.getByTestId("close-settings").click();
  await say(ventana.page, "edit tres.txt");
  await expect(card(ventana.page)).toBeVisible();
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("Rechazar y Decir qué hacer impiden escribir y lo dejan escrito", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit uno.txt");
  await ventana.page.getByTestId("approval-deny").click();
  await idle(ventana.page);
  expect(existsSync(file("uno.txt"))).toBe(false);
  await expect(ventana.page.getByTestId("transcript")).toContainText("Rechazado: Claude quiere escribir uno.txt");

  await say(ventana.page, "edit dos.txt");
  await ventana.page.getByTestId("approval-tell").click();
  await ventana.page.getByTestId("approval-tell-input").fill("usa otro nombre");
  await ventana.page.getByTestId("approval-tell-send").click();
  await idle(ventana.page);
  expect(existsSync(file("dos.txt"))).toBe(false);
  await closeEverything(ventana);
});

test("un lote se resuelve de una vez", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit2");
  await expect(ventana.page.getByTestId("approval-count")).toHaveText("2 peticiones");
  await ventana.page.getByTestId("approval-allow-all").click();
  await idle(ventana.page);
  expect(existsSync(file("a1.txt")) && existsSync(file("a2.txt"))).toBe(true);
  await closeEverything(ventana);
});

test("una regla de rechazo gana en todos los modos, y Acceso total pide confirmación", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await addRule(ventana.page, "deny", "herramienta", "Write");
  const modo = ventana.page.getByTestId("mode-select");

  await sayDone(ventana.page, "edit preguntar.txt");
  await expect(card(ventana.page)).toBeHidden();

  await chooseMode(ventana.page, "aceptar_ediciones");
  await sayDone(ventana.page, "edit ediciones.txt");

  await chooseMode(ventana.page, "automatico");
  await sayDone(ventana.page, "edit automatico.txt");

  await chooseMode(ventana.page, "acceso_total");
  const dialogo = ventana.page.getByTestId("full-access-dialog");
  await expect(dialogo).toBeVisible();
  await ventana.page.getByTestId("full-access-cancel").click();
  await expect(modo).toHaveAttribute("data-value", "automatico");
  await chooseMode(ventana.page, "acceso_total");
  await ventana.page.getByTestId("full-access-confirm").click();
  await expect(modo).toHaveAttribute("data-value", "acceso_total");
  await sayDone(ventana.page, "edit total.txt");

  for (const name of ["preguntar", "ediciones", "automatico", "total"]) {
    expect(existsSync(file(`${name}.txt`)), name).toBe(false);
  }

  // Acceso total no queda de predeterminado.
  await newConversation(ventana.page);
  await expect(ventana.page.getByTestId("mode-select")).toHaveAttribute("data-value", "preguntar");
  await closeEverything(ventana);
});

test("cargo test; rm x no entra por la regla cargo test *", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await addRule(ventana.page, "allow", "comando", "cargo test *");
  await sayDone(ventana.page, "bash cargo test -q");
  await expect(card(ventana.page)).toBeHidden();

  await say(ventana.page, "bash cargo test; rm x");
  await expect(card(ventana.page)).toBeVisible();
  await expect(ventana.page.getByTestId("approval-preview")).toHaveText("cargo test; rm x");
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("un comando con un secreto no se puede recordar, y la tarjeta lo explica", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "bash curl -H Bearer abc");
  await expect(ventana.page.getByTestId("remember-blocked")).toContainText("secreto");
  await expect(ventana.page.getByTestId("approval-remember")).toHaveCount(0);
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("una tarjeta sobrevive a cerrar la ventana", async () => {
  let ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit uno.txt");
  await expect(card(ventana.page)).toBeVisible();
  requestClose(ventana.child.pid);
  await ventana.page.getByTestId("close-keep").click();
  await waitDead(ventana.child.pid);

  ventana = await entorno.open();
  await expect(card(ventana.page)).toBeVisible();
  await ventana.page.getByTestId("approval-allow").click();
  await idle(ventana.page);
  expect(existsSync(file("uno.txt"))).toBe(true);
  await closeEverything(ventana);
});

test("si el núcleo muere con una tarjeta, al responder se reanuda", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "edit uno.txt");
  await expect(card(ventana.page)).toBeVisible();
  forceKill(await corePid(ventana.page));
  await ventana.page.getByTestId("restart-core").click();
  await expect(ventana.page.getByTestId("approval-durable")).toBeVisible({ timeout: 20_000 });
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "waiting_decision");
  await expect(ventana.page.getByTestId("turn-problem")).toContainText("Responde a la tarjeta");
  await ventana.page.getByTestId("approval-allow").click();
  await idle(ventana.page);
  expect(existsSync(file("uno.txt"))).toBe(true);
  await closeEverything(ventana);
});

test("si la CLI corta la espera, al responder se reanuda", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "cut");
  await expect(ventana.page.getByTestId("approval-durable")).toBeVisible({ timeout: 20_000 });
  await ventana.page.getByTestId("approval-allow").click();
  await idle(ventana.page);
  expect(existsSync(file("cortado.txt"))).toBe(true);
  await closeEverything(ventana);
});

test("Ajustes muestra la cobertura por proveedor", async () => {
  const ventana = await entorno.open();
  await ventana.page.getByTestId("open-settings").click();
  const tabla = ventana.page.getByTestId("coverage");
  await expect(tabla).toContainText("Ninguna, con aviso permanente");
  await expect(tabla).toContainText("manual con tarjetas");
  await ventana.page.getByTestId("close-settings").click();
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
});
