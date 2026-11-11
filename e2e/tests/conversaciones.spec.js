// H10-18: archivar, fijar y las opciones de cada conversación en la barra lateral.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { Entorno, expectNoProcesses, openConversation, requestClose, say, waitDead } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const capturas = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "roadmap", "h10-capturas");
/** Con CAPTURAS=1 guarda las imágenes que pide la ficha de H10-18. */
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(capturas, { recursive: true });
  await page.screenshot({ path: join(capturas, `h10-18-${nombre}.png`) });
}

const rows = (page) => page.getByTestId("conversation-row");
const titles = async (page) => page.getByTestId("conversation").locator("span.min-w-0.flex-1").allTextContents();
const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const rowOf = (page, title) => rows(page).filter({ hasText: title });

/** Una conversación con su turno terminado, titulada por su primer mensaje. */
async function conversationDone(page, text) {
  await say(page, text);
  await expect(current(page)).toContainText(text);
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

/** Dos conversaciones del mismo proyecto: la primera «uno» y la segunda «dos» (la actual). */
async function two(page) {
  await openConversation(page);
  await conversationDone(page, "uno");
  await page.getByRole("heading", { name: "proyecto" }).hover();
  await page.getByTestId("project-new").click();
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  await conversationDone(page, "dos");
}

async function options(page, title) {
  const row = rowOf(page, title);
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await expect(page.getByRole("menu", { name: "Opciones de la conversación" })).toBeVisible();
}

test("al pasar el ratón salen Archivar, Fijar y Opciones, y no antes", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  const row = rowOf(page, "hola");
  await page.mouse.move(900, 500);
  // Los tres botones comparten contenedor, y es él quien se esconde.
  const buttons = row.getByTestId("conversation-archive").locator("..");
  await expect(buttons).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(buttons).toHaveCSS("opacity", "1");
  await expect(row.getByTestId("conversation-archive")).toHaveAccessibleName("Archivar");
  await expect(row.getByTestId("conversation-pin")).toHaveAccessibleName("Fijar");
  await expect(row.getByTestId("conversation-options")).toHaveAccessibleName("Opciones");
  await capturar(page, "botones");
});

test("fijar sube la conversación, la marca, y desfijar la suelta", async () => {
  const { page } = await entorno.open();
  await two(page);
  // La más reciente va primero.
  expect(await titles(page)).toEqual(["dos", "uno"]);
  await rowOf(page, "uno").hover();
  await rowOf(page, "uno").getByTestId("conversation-pin").click();
  await expect(rowOf(page, "uno")).toHaveAttribute("data-pinned", "true");
  await expect(rowOf(page, "uno").getByTestId("pinned-mark")).toBeVisible();
  expect(await titles(page)).toEqual(["uno", "dos"]);

  // El menú lo dice, y desde él se suelta.
  await options(page, "uno");
  await page.getByTestId("conversation-pin-menu-item").click();
  await expect(rowOf(page, "uno")).toHaveAttribute("data-pinned", "false");
  expect(await titles(page)).toEqual(["dos", "uno"]);
});

test("renombrar en su sitio: Intro guarda, Escape y un título vacío lo dejan como estaba", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");

  await options(page, "hola");
  await page.getByTestId("conversation-rename-menu-item").click();
  const field = page.getByTestId("conversation-rename");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("hola");
  await field.fill("Mi plan");
  await field.press("Enter");
  await expect(field).toHaveCount(0);
  await expect(current(page)).toContainText("Mi plan");
  await expect(page.getByTestId("title")).toHaveText("Mi plan");

  await options(page, "Mi plan");
  await page.getByTestId("conversation-rename-menu-item").click();
  await field.fill("otro");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(current(page)).toContainText("Mi plan");

  await options(page, "Mi plan");
  await page.getByTestId("conversation-rename-menu-item").click();
  await field.fill("   ");
  await field.press("Enter");
  await expect(current(page)).toContainText("Mi plan");
});

test("marcar como no leída deja el punto de «terminó, sin ver», y como leída lo quita", async () => {
  const { page } = await entorno.open();
  await two(page);
  // Sin ver solo lo que no estás mirando: «uno» ya está visto.
  await expect(page.getByTestId("conversation").filter({ hasText: "uno" })).toHaveAttribute("data-attention", "idle");
  await options(page, "uno");
  await page.getByTestId("conversation-mark-read-menu-item").click();
  await expect(page.getByTestId("conversation").filter({ hasText: "uno" })).toHaveAttribute("data-attention", "done");

  await options(page, "uno");
  await expect(page.getByTestId("conversation-mark-read-menu-item")).toHaveText("Marcar como leída");
  await page.getByTestId("conversation-mark-read-menu-item").click();
  await expect(page.getByTestId("conversation").filter({ hasText: "uno" })).toHaveAttribute("data-attention", "idle");
});

test("Copiar abre al pasar el ratón con nombre, ID, proyecto y carpeta", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  await options(page, "hola");
  await page.getByTestId("conversation-copy-submenu").hover();
  for (const id of ["name", "id", "project", "folder"]) {
    await expect(page.getByTestId(`conversation-copy-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId("conversation-copy-project")).toHaveText("Nombre del proyecto");
  await capturar(page, "menu");
  await page.getByTestId("conversation-copy-name").click();
  await expect(page.getByRole("menu", { name: "Opciones de la conversación" })).toHaveCount(0);
});

test("el menú de una conversación se cierra con Escape y por fuera, y se mueve con el teclado", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  const menu = page.getByRole("menu", { name: "Opciones de la conversación" });
  await options(page, "hola");
  await expect(page.getByTestId("conversation-rename-menu-item")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("conversation-pin-menu-item")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await options(page, "hola");
  // AG-4: con el menú abierto el resto de la ventana queda inerte (interactions.md): el clic fuera solo cierra.
  const composer = await page.getByTestId("composer-input").boundingBox();
  await page.mouse.click(composer.x + 20, composer.y + composer.height / 2);
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("composer-input")).not.toBeFocused();
});

test("archivar la saca de la lista; «Ver solo archivadas» la muestra y Restaurar la devuelve", async () => {
  const { page } = await entorno.open();
  await two(page);
  await rowOf(page, "uno").hover();
  await rowOf(page, "uno").getByTestId("conversation-archive").click();
  await expect(rows(page)).toHaveCount(1);
  expect(await titles(page)).toEqual(["dos"]);

  await page.getByTestId("view-options").click();
  await page.getByTestId("view-only-archived").click();
  await page.keyboard.press("Escape");
  expect(await titles(page)).toEqual(["uno"]);
  await expect(page.getByTestId("projects-collapse")).toContainText("Archivadas");
  await expect(rowOf(page, "uno")).toHaveAttribute("data-archived", "true");
  // Lo archivado ya no pide atención: ni punto ni Inbox.
  await options(page, "uno");
  await expect(page.getByTestId("conversation-restore-menu-item")).toBeVisible();
  await expect(page.getByTestId("conversation-rename-menu-item")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await rowOf(page, "uno").hover();
  await rowOf(page, "uno").getByTestId("conversation-restore").click();
  await expect(page.getByTestId("list-empty")).toHaveText("No hay conversaciones archivadas");

  await page.getByTestId("view-options").click();
  await page.getByTestId("view-only-archived").click();
  await page.keyboard.press("Escape");
  expect((await titles(page)).sort()).toEqual(["dos", "uno"]);
});

test("archivar la que estás viendo te lleva a la siguiente", async () => {
  const { page } = await entorno.open();
  await two(page);
  await expect(current(page)).toContainText("dos");
  await rowOf(page, "dos").hover();
  await rowOf(page, "dos").getByTestId("conversation-archive").click();
  await expect(current(page)).toContainText("uno");
});

test("eliminar pide confirmar: Cancelar la conserva y Eliminar la borra con sus mensajes", async () => {
  const { page } = await entorno.open();
  await two(page);
  await options(page, "uno");
  await page.getByTestId("conversation-delete-menu-item").click();
  const dialog = page.getByTestId("delete-dialog");
  await expect(dialog).toContainText("¿Eliminar «uno»?");
  await expect(page.getByTestId("delete-cancel")).toBeFocused();
  await page.getByTestId("delete-cancel").click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);

  await options(page, "uno");
  await page.getByTestId("conversation-delete-menu-item").click();
  await page.getByTestId("delete-confirm").click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  expect(await titles(page)).toEqual(["dos"]);
  await expect(page.getByTestId("command-error")).toHaveCount(0);

  // La que estás viendo: se borra y la ventana pasa a otra, o a la pantalla de empezar.
  await options(page, "dos");
  await page.getByTestId("conversation-delete-menu-item").click();
  await page.getByTestId("delete-confirm").click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByTestId("composer-input")).toHaveCount(0);
});

test("con un turno en curso no se archiva ni se elimina, y el motivo se ve", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "slow");
  await expect(page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });
  const row = rows(page).first();
  await row.hover();
  await expect(row.getByTestId("conversation-archive")).toBeDisabled();
  // AG-5: el motivo sale en el tooltip del botón (antes, en su `title`).
  await row.getByTestId("conversation-archive").hover();
  await expect(page.getByRole("tooltip")).toContainText("Espera a que termine");
  await row.getByTestId("conversation-options").click();
  await expect(page.getByTestId("conversation-archive-menu-item")).toBeDisabled();
  await expect(page.getByTestId("conversation-delete-menu-item")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByTestId("stop").click();
});

test("fijada, renombrada y archivada sobreviven a cerrar y abrir la app", async () => {
  let ventana = await entorno.open();
  let { page } = ventana;
  await two(page);
  await options(page, "uno");
  await page.getByTestId("conversation-rename-menu-item").click();
  await page.getByTestId("conversation-rename").fill("Uno fijada");
  await page.getByTestId("conversation-rename").press("Enter");
  await rowOf(page, "Uno fijada").hover();
  await rowOf(page, "Uno fijada").getByTestId("conversation-pin").click();
  await rowOf(page, "dos").hover();
  await rowOf(page, "dos").getByTestId("conversation-archive").click();
  await expect(rows(page)).toHaveCount(1);
  await page.waitForTimeout(600);

  await requestClose(ventana.child.pid);
  if (await page.getByTestId("close-dialog").isVisible().catch(() => false)) {
    await page.getByTestId("close-stop").click();
  }
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});
  await expectNoProcesses(entorno.dir);

  ventana = await entorno.open();
  ({ page } = ventana);
  await rows(page).first().waitFor();
  expect(await titles(page)).toEqual(["Uno fijada"]);
  await expect(rowOf(page, "Uno fijada")).toHaveAttribute("data-pinned", "true");
  await page.getByTestId("view-options").click();
  await page.getByTestId("view-only-archived").click();
  await page.keyboard.press("Escape");
  expect(await titles(page)).toEqual(["dos"]);
});
