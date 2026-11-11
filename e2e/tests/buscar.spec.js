// H10-16: el buscador modal (Ctrl + K): conversaciones, proyectos, archivos y comandos.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

const capturas = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "roadmap", "h10-capturas");
/** Con CAPTURAS=1 guarda las imágenes que pide la ficha de H10-16. */
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(capturas, { recursive: true });
  // La entrada del buscador dura ~150 ms: se espera a que termine.
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(capturas, `h10-16-${nombre}.png`) });
}

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const palette = (page) => page.getByTestId("search-palette");
const results = (page) => page.getByTestId("search-result");

/** Escribe un mensaje y espera a que el turno termine. */
async function sayDone(page, text) {
  await say(page, text);
  await expect(current(page)).toContainText(text.slice(0, 10));
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

test("se abre con el botón y con Ctrl + K, es un diálogo accesible y Escape lo cierra devolviendo el foco", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "primera conversacion");

  const button = page.getByTestId("open-search");
  await expect(palette(page)).toHaveCount(0);
  await button.click();
  await expect(palette(page)).toBeVisible();
  await expect(palette(page)).toHaveAttribute("role", "dialog");
  await expect(palette(page)).toHaveAttribute("aria-modal", "true");
  await expect(palette(page)).toHaveAccessibleName("Buscar");
  const input = page.getByTestId("search-input");
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("role", "combobox");
  await expect(input).toHaveAttribute("placeholder", "Buscar conversaciones…");
  // Siempre abre en Conversaciones; la primera fila es la activa y el combobox la señala.
  await expect(page.getByTestId("search-mode")).toContainText("Conversaciones");
  await expect(page.getByRole("listbox")).toBeVisible();
  const first = results(page).first();
  await expect(first).toHaveAttribute("role", "option");
  await expect(first).toHaveAttribute("aria-selected", "true");
  const id = await first.getAttribute("id");
  await expect(input).toHaveAttribute("aria-activedescendant", id);

  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  // Con el teclado: Ctrl + K abre aunque el foco esté en el compositor, y Escape devuelve el foco ahí.
  await page.getByTestId("composer-input").focus();
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await expect(input).toBeFocused();
  // Con el buscador abierto, el foco no se escapa con Tab.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="search-palette"]'))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByTestId("composer-input")).toBeFocused();

  // Pulsar fuera también cierra.
  await button.click();
  await expect(palette(page)).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(palette(page)).toHaveCount(0);
});

// AG-5 (4.3): como la referencia (14-search.png), la caja mide 640 px, se centra en la ventana y su borde
// superior queda a un cuarto del alto; si centrada en la ventana tapara la barra lateral, se centra en el
// área principal, como antes.
test("el buscador se centra en la ventana, a un cuarto del alto, sin tapar la barra lateral", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "primera conversacion");
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));

  await page.getByTestId("open-search").click();
  await expect(palette(page)).toBeVisible();
  await page.waitForTimeout(400);
  const main = await page.locator("main").boundingBox();
  const sidebar = await page.getByTestId("new-conversation").boundingBox();
  const box = await palette(page).boundingBox();
  // Sobre `main`, a la derecha de la barra lateral; centrada en la ventana si cabe así, y si no, en `main`.
  expect(main.x).toBeGreaterThan(200);
  expect(box.x).toBeGreaterThanOrEqual(main.x);
  expect(box.x).toBeGreaterThan(sidebar.x + sidebar.width - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width);
  const enVentana = (size.width - Math.min(640, size.width - 32)) / 2 >= main.x + 16;
  const centro = enVentana ? size.width / 2 : main.x + main.width / 2;
  expect(Math.abs(box.x + box.width / 2 - centro)).toBeLessThanOrEqual(1);
  expect(box.width).toBeLessThanOrEqual(640);
  // Su borde superior queda a un cuarto del alto; no pasa del 60 % de alto.
  expect(Math.abs(box.y - size.height * 0.25)).toBeLessThanOrEqual(2);
  expect(box.height).toBeLessThanOrEqual(size.height * 0.6 + 1);
  await page.keyboard.press("Escape");

  // Con la barra plegada, el área principal es todo el ancho.
  await page.getByTestId("toggle-sidebar").click();
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await page.waitForTimeout(400);
  const folded = await palette(page).boundingBox();
  expect(Math.abs(folded.x + folded.width / 2 - size.width / 2)).toBeLessThanOrEqual(1);
});

test("busca una conversación sin acentos ni mayúsculas, la abre con Enter y las flechas dan la vuelta", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "Revisión del diseño");
  await page.getByTestId("project-new").click({ force: true });
  await expect(current(page)).toContainText("Nueva conversación");
  await sayDone(page, "Otra cosa distinta");
  await expect(current(page)).toContainText("Otra cosa");

  await page.keyboard.press("Control+k");
  // Sin texto salen todas, la más reciente primero, con su proyecto y su antigüedad.
  await expect(results(page)).toHaveCount(2);
  await expect(results(page).first()).toContainText("Otra cosa distinta");
  await expect(results(page).first()).toContainText("proyecto");
  await expect(results(page).first()).toContainText("ahora");
  await capturar(page, "conversaciones");

  // Las flechas dan la vuelta.
  await page.keyboard.press("ArrowDown");
  await expect(results(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(results(page).first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(results(page).nth(1)).toHaveAttribute("aria-selected", "true");

  await page.getByTestId("search-input").fill("DISENO");
  await expect(results(page)).toHaveCount(1);
  await expect(results(page).first()).toContainText("Revisión del diseño");
  await expect(results(page).first().locator("mark")).toHaveText("diseño");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(current(page)).toContainText("Revisión del diseño");

  // Sin coincidencias, se dice.
  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill("zzzz");
  await expect(results(page)).toHaveCount(0);
  await expect(page.getByTestId("search-empty")).toContainText("Ninguna conversación coincide");
  await page.keyboard.press("Escape");
});

test("los menús de modo y de filtro: ✓ en el actual, Escape cierra primero el menú y el filtro se recuerda", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "hola buscador");

  await page.getByTestId("open-search").click();
  const mode = page.getByTestId("search-mode");
  await mode.click();
  const menu = page.getByRole("menu", { name: "Modo de búsqueda" });
  await expect(menu).toBeVisible();
  await expect(mode).toHaveAttribute("aria-expanded", "true");
  const radios = menu.getByRole("menuitemradio");
  await expect(radios).toHaveText([/^Comandos$/, /^Archivos$/, /^Conversaciones$/, /^Proyectos$/]);
  await expect(page.getByTestId("search-mode-conversations")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("search-mode-commands")).toHaveAttribute("aria-checked", "false");
  await capturar(page, "menu-modo");

  // Escape cierra el menú y deja el buscador abierto, con el foco en el input.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(palette(page)).toBeVisible();
  await expect(page.getByTestId("search-input")).toBeFocused();

  // El filtro solo existe en Conversaciones.
  const filter = page.getByTestId("search-filter");
  await filter.click();
  const filterMenu = page.getByRole("menu", { name: "Ordenar y filtrar" });
  await expect(filterMenu).toBeVisible();
  await expect(page.getByTestId("search-sort")).toContainText("Última actividad");
  await expect(page.getByRole("menuitemcheckbox")).toHaveText(["Solo sin ver", "Solo las que te necesitan", "Ocultar workers"]);
  await capturar(page, "menu-filtro");
  await page.getByTestId("search-sort").click();
  await expect(page.getByTestId("search-sort-activity")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("search-filter-unread").click();
  await expect(page.getByTestId("search-filter-unread")).toHaveAttribute("aria-checked", "true");
  await expect(filterMenu).toBeVisible();
  // Nada está sin ver (la conversación abierta): el filtro la oculta y se dice.
  await expect(results(page)).toHaveCount(0);
  await expect(page.getByTestId("search-empty")).toContainText("filtro");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("af.buscar.vista")).filterUnread)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(filterMenu).toHaveCount(0);
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);

  // El filtro se recuerda al volver a abrir; el modo, no.
  await page.keyboard.press("Control+k");
  await expect(results(page)).toHaveCount(0);
  await expect(filter).toHaveAttribute("data-filtered", "true");
  await filter.click();
  await page.getByTestId("search-filter-unread").click();
  await page.getByTestId("search-sort").click();
  await page.getByTestId("search-sort-title").click();
  await expect(results(page)).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("af.buscar.vista")))).toMatchObject({
    sort: "title",
    filterUnread: false,
  });
  await page.keyboard.press("Escape");
});

test("Proyectos: con el selector y con el prefijo; Enter abre una conversación nueva en el proyecto", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "para tener un proyecto");
  await expect(page.getByTestId("conversation")).toHaveCount(1);

  await page.getByTestId("open-search").click();
  await page.getByTestId("search-mode").click();
  await page.getByTestId("search-mode-projects").click();
  await expect(page.getByTestId("search-mode")).toContainText("Proyectos");
  await expect(page.getByTestId("search-input")).toHaveAttribute("placeholder", "Buscar proyectos…");
  await expect(page.getByTestId("search-input")).toBeFocused();
  await expect(results(page)).toHaveCount(1);
  await expect(results(page).first()).toHaveAttribute("data-kind", "project");
  await expect(results(page).first()).toContainText("proyecto");
  // El filtro de conversaciones no tiene sentido aquí.
  await expect(page.getByTestId("search-filter")).toHaveCount(0);

  // Retroceso con el input vacío vuelve a Conversaciones.
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("search-mode")).toContainText("Conversaciones");
  await expect(results(page).first()).toHaveAttribute("data-kind", "conversation");

  // Con el prefijo (en español y en inglés), el texto se quita del input.
  await page.getByTestId("search-input").fill("proyectos:");
  await expect(page.getByTestId("search-mode")).toContainText("Proyectos");
  await expect(page.getByTestId("search-input")).toHaveValue("");
  await page.getByTestId("search-input").fill("zzzz");
  await expect(results(page)).toHaveCount(0);
  await expect(page.getByTestId("search-empty")).toContainText("Ningún proyecto coincide");
  await page.getByTestId("search-input").fill("");
  await page.getByTestId("search-input").fill("conversations:");
  await expect(page.getByTestId("search-mode")).toContainText("Conversaciones");
  await page.getByTestId("search-input").fill("projects:proy");
  await expect(page.getByTestId("search-mode")).toContainText("Proyectos");
  await expect(page.getByTestId("search-input")).toHaveValue("proy");
  await expect(results(page)).toHaveCount(1);

  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  await expect(current(page)).toContainText("Nueva conversación");
});

test("Archivos busca en las carpetas de la conversación y Enter lo abre en el panel de archivos", async () => {
  mkdirSync(join(entorno.carpeta, "notas", "viejas"), { recursive: true });
  mkdirSync(join(entorno.carpeta, "node_modules", "paquete"), { recursive: true });
  mkdirSync(join(entorno.carpeta, ".oculta"), { recursive: true });
  writeFileSync(join(entorno.carpeta, "notas", "lista-de-compras.txt"), "leche y pan\n");
  writeFileSync(join(entorno.carpeta, "notas", "viejas", "idea.md"), "algo\n");
  writeFileSync(join(entorno.carpeta, "node_modules", "paquete", "ignorado.js"), "x\n");
  writeFileSync(join(entorno.carpeta, ".oculta", "secreto.txt"), "x\n");
  writeFileSync(join(entorno.carpeta, "README.md"), "# proyecto\n");

  const { page } = await entorno.open();
  // Sin conversación no hay carpetas donde buscar.
  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill("archivos:");
  await expect(page.getByTestId("search-empty")).toHaveText("Abre una conversación para buscar en sus carpetas");
  await page.keyboard.press("Escape");

  await openConversation(page);
  await sayDone(page, "mirar archivos");

  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill("archivos: COMPRAS");
  await expect(page.getByTestId("search-mode")).toContainText("Archivos");
  await expect(results(page)).toHaveCount(1);
  const row = results(page).first();
  await expect(row).toHaveAttribute("data-kind", "file");
  await expect(row).toContainText("lista-de-compras.txt");
  await expect(row).toContainText("notas");
  await capturar(page, "archivos");

  // Lo que no se indexa: dependencias y carpetas ocultas. Lo difuso, sí.
  await page.getByTestId("search-input").fill("ignorado");
  await expect(results(page)).toHaveCount(0);
  await page.getByTestId("search-input").fill("secreto");
  await expect(results(page)).toHaveCount(0);
  await page.getByTestId("search-input").fill("idea.md");
  await expect(results(page)).toHaveCount(1);
  await page.getByTestId("search-input").fill("lsdc");
  await expect(results(page)).toHaveCount(1);
  await expect(results(page).first()).toContainText("lista-de-compras.txt");

  await page.getByTestId("search-input").fill("compras");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByTestId("files-panel")).toBeVisible();
  await expect(page.getByTestId("file-text")).toHaveText("leche y pan");
  // Volver a la lista deja ver su carpeta.
  await page.getByTestId("files-back").click();
  await expect(page.getByTestId("file-entry")).toHaveText(["viejas/", "lista-de-compras.txt"]);
});

test("Comandos: «>» cambia de modo, Enter ejecuta y las órdenes que no aplican no salen", async () => {
  const { page } = await entorno.open();
  // Sin conversación abierta no hay terminal ni paneles.
  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill(">");
  await expect(page.getByTestId("search-mode")).toContainText("Comandos");
  await expect(results(page).filter({ hasText: "Abrir terminal" })).toHaveCount(0);
  await expect(results(page).filter({ hasText: "Ajustes" })).toHaveCount(1);
  await page.keyboard.press("Escape");

  await openConversation(page);
  await sayDone(page, "hola comandos");

  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill(">");
  await expect(results(page).filter({ hasText: "Abrir terminal" })).toHaveCount(1);
  const toggle = results(page).filter({ hasText: "Mostrar u ocultar la barra lateral" });
  await expect(toggle).toContainText("Ctrl + B");
  await expect(results(page).filter({ hasText: "Marcar todo como visto" })).toHaveCount(0);
  await capturar(page, "comandos");

  // El atajo de la fila hace lo mismo que la fila.
  await page.getByTestId("search-input").fill(">barra");
  await expect(results(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toBeVisible();

  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill(">ajustes");
  await expect(page.getByTestId("search-mode")).toContainText("Comandos");
  await expect(results(page)).toHaveCount(1);
  await expect(results(page).first()).toHaveAttribute("data-kind", "command");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByTestId("settings")).toBeVisible();

  // Ver archivos: abre el panel de archivos.
  await page.getByTestId("close-settings").click();
  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill("comandos:ver archivos");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("files-panel")).toBeVisible();

  // Con el buscador abierto, los demás atajos esperan.
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toBeVisible();
  await page.keyboard.press("Escape");
});
