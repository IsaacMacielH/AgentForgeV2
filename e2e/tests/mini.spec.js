// OC-62: ventana de mini chat abierta desde Ajustes o atajo global.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, openSettings, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("el mini chat se abre con la última conversación y envía", async () => {
  const { page, browser } = await entorno.open();

  // En la principal, envía "hola"
  await openConversation(page);
  await say(page, "hola");
  await expect(page.getByTestId("transcript")).toContainText("hola", { timeout: 15_000 });

  // Abre Ajustes → Atajos y pulsa mini-open
  await openSettings(page, "atajos");
  const openBtn = page.getByTestId("mini-open");
  await expect(openBtn).toBeVisible();
  await openBtn.click();

  // Playwright ve una segunda página (browser.contexts()[0].pages() pasa a tener dos)
  const context = browser.contexts()[0];
  await expect.poll(() => context.pages().length, { timeout: 15_000 }).toBe(2);

  const miniPage = context.pages().find((p) => p.url().includes("mini=1"));
  expect(miniPage).toBeDefined();

  // En ella el transcript contiene "hola"
  await expect(miniPage.getByTestId("transcript")).toContainText("hola", { timeout: 15_000 });

  // Envía desde el mini
  await say(miniPage, "desde el mini");

  // La ventana principal acaba mostrando ese mensaje
  await expect(page.getByTestId("transcript")).toContainText("desde el mini", { timeout: 15_000 });
});

test("cerrarlo no deja procesos de más", async () => {
  const { page, browser } = await entorno.open();

  await openConversation(page);
  await openSettings(page, "atajos");

  // Abre el mini chat
  const openBtn = page.getByTestId("mini-open");
  await expect(openBtn).toBeVisible();
  await openBtn.click();

  const context = browser.contexts()[0];
  await expect.poll(() => context.pages().length, { timeout: 15_000 }).toBe(2);

  // mini-open otra vez la cierra; queda una sola página
  await openBtn.click();
  await expect.poll(() => context.pages().length, { timeout: 15_000 }).toBe(1);
});

test("el mini chat pide confirmación antes de Acceso total", async () => {
  const { page, browser } = await entorno.open();

  await openConversation(page);
  await openSettings(page, "atajos");
  await page.getByTestId("mini-open").click();

  const context = browser.contexts()[0];
  await expect.poll(() => context.pages().length, { timeout: 15_000 }).toBe(2);
  const mini = context.pages().find((candidate) => candidate.url().includes("mini=1"));
  expect(mini).toBeDefined();

  const modo = mini.getByTestId("mode-select");
  await expect(modo).toHaveAttribute("data-value", "preguntar");
  await modo.click();
  await mini.getByTestId("mode-select-acceso_total").click();
  const dialogo = mini.getByTestId("full-access-dialog");
  await expect(dialogo).toBeVisible();

  // Cancelar no cambia nada.
  await mini.getByTestId("full-access-cancel").click();
  await expect(dialogo).toHaveCount(0);
  await expect(modo).toHaveAttribute("data-value", "preguntar");

  // Confirmar sí lo aplica, también desde el mini chat.
  await modo.click();
  await mini.getByTestId("mode-select-acceso_total").click();
  await mini.getByTestId("full-access-confirm").click();
  await expect(modo).toHaveAttribute("data-value", "acceso_total");
});
