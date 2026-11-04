// H10-15: el título aparte, la barra lateral plegable y la cabecera «Proyectos» con sus opciones de vista.
import { mkdirSync } from "node:fs";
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
/** Con CAPTURAS=1 guarda las imágenes que pide la ficha de H10-15. */
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(capturas, { recursive: true });
  await page.screenshot({ path: join(capturas, `h10-15-${nombre}.png`) });
}

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

/** Una conversación con un turno terminado, para que haya algo que listar. */
async function conversationDone(page) {
  await openConversation(page);
  await say(page, "hola");
  await expect(current(page)).not.toContainText("Nueva conversación");
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

test("plegar la barra lateral deja el título a la vista y el contenido ocupa el resto", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);

  const toggle = page.getByTestId("toggle-sidebar");
  const title = page.getByRole("heading", { name: "AgentForge" });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAccessibleName("Mostrar u ocultar la barra lateral");
  await expect(page.getByTestId("open-search")).toHaveAttribute("title", "Buscar (Ctrl + K)");
  await expect(page.getByTestId("new-conversation")).toBeVisible();
  const titleBox = await title.boundingBox();
  const mainBox = await page.locator("main").boundingBox();
  await capturar(page, "abierta");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  for (const id of ["new-conversation", "open-settings", "connection", "projects-collapse"]) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  // El panel del título no se mueve ni se oculta; el contenido pasa a ocupar todo el ancho.
  await expect(title).toBeVisible();
  await expect(page.getByTestId("open-search")).toBeVisible();
  expect(await title.boundingBox()).toEqual(titleBox);
  const closedMain = await page.locator("main").boundingBox();
  expect(closedMain.x).toBe(0);
  expect(closedMain.width).toBeGreaterThan(mainBox.width + 200);
  expect(await page.evaluate(() => localStorage.getItem("af.sidebar.abierta"))).toBe("false");
  // H10-17: la cabecera de la conversación comparte fila con el panel del título, a su derecha, y el chat
  // ocupa todo el alto restante: nada de una segunda fila vacía.
  await expectHeaderInTitleRow(page, titleBox);
  await capturar(page, "plegada");

  // Ctrl + B hace lo mismo desde el teclado.
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toBeVisible();
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByTestId("new-conversation")).toBeVisible();
  await expect(page.getByTestId("conversation")).toHaveCount(1);
});

/** La cabecera comparte fila con el título: misma altura, a su derecha, y el contenido empieza justo debajo. */
async function expectHeaderInTitleRow(page, titleBox) {
  const panel = page.getByTestId("toggle-sidebar").locator("xpath=..");
  const panelBox = await panel.boundingBox();
  const header = await page.getByTestId("title").locator("xpath=..").boundingBox();
  const main = await page.locator("main").boundingBox();
  const viewport = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  // El escalado de la pantalla hace fraccionarias las medidas: 44 y 272 px, con 1 px de margen.
  const row = panelBox.height;
  expect(panelBox.y).toBe(0);
  expect(Math.abs(row - 44)).toBeLessThanOrEqual(1);
  expect(Math.abs(panelBox.width - 272)).toBeLessThanOrEqual(1);
  expect(Math.abs(header.y - panelBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(header.height - panelBox.height)).toBeLessThanOrEqual(1);
  expect(header.x).toBeGreaterThanOrEqual(panelBox.x + panelBox.width - 1);
  expect(header.x + header.width).toBeLessThanOrEqual(viewport.width + 1);
  for (const id of ["open-tui", "open-terminal", "open-diff", "open-files", "open-browser"]) {
    const box = await page.getByTestId(id).boundingBox();
    expect(Math.abs(box.y + box.height / 2 - row / 2)).toBeLessThanOrEqual(2);
  }
  // El contenido arranca justo bajo la fila y llega hasta abajo; el título de siempre sigue donde estaba.
  expect(Math.abs(main.y - row)).toBeLessThanOrEqual(1);
  expect(main.x).toBe(0);
  expect(Math.abs(main.y + main.height - viewport.height)).toBeLessThanOrEqual(1);
  const heading = await page.getByRole("heading", { name: "AgentForge" }).boundingBox();
  expect(heading).toEqual(titleBox);
  // El primer elemento del chat no queda a una segunda fila: el transcript empieza donde la fila acaba.
  const transcript = await page.getByTestId("canvas").boundingBox();
  expect(Math.abs(transcript.y - row)).toBeLessThanOrEqual(1);
}

test("plegada, la cabecera sigue en la fila del título con paneles abiertos y sin conversación", async () => {
  const { page } = await entorno.open();
  // Sin conversación: la pantalla de inicio ocupa todo lo que hay bajo el título, sin solaparlo.
  const toggle = page.getByTestId("toggle-sidebar");
  const titleBox = await page.getByRole("heading", { name: "AgentForge" }).boundingBox();
  await toggle.click();
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  const empty = page.getByTestId("empty");
  await expect(empty).toBeVisible();
  const panelBox = await toggle.locator("xpath=..").boundingBox();
  const emptyBox = await empty.boundingBox();
  expect(emptyBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height - 1);
  expect(emptyBox.x).toBe(0);
  await expect(page.getByTestId("title")).toHaveCount(0);
  expect(await page.getByRole("heading", { name: "AgentForge" }).boundingBox()).toEqual(titleBox);
  await toggle.click();

  await conversationDone(page);
  await toggle.click();
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  await expectHeaderInTitleRow(page, titleBox);

  // Con paneles en el lienzo (archivos y terminal) la cabecera no se mueve ni se solapa con las pestañas.
  await page.getByTestId("open-files").click();
  await expect(page.getByTestId("panel-tab").first()).toBeVisible();
  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("panel-tab")).toHaveCount(2);
  await expectHeaderInTitleRow(page, titleBox);
  const tabs = await page.getByRole("tablist").first().boundingBox();
  expect(tabs.y).toBeGreaterThanOrEqual(panelBox.height - 1);
  expect(await page.getByTestId("title").isVisible()).toBe(true);

  // Con la barra a la vista, la cabecera vuelve sobre el chat.
  await toggle.click();
  const main = await page.locator("main").boundingBox();
  const header = await page.getByTestId("title").boundingBox();
  expect(header.x).toBeGreaterThanOrEqual(main.x);
  expect(await page.getByRole("heading", { name: "AgentForge" }).boundingBox()).toEqual(titleBox);
});

test("la flecha de la cabecera «Proyectos» pliega toda la lista", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);

  const collapse = page.getByTestId("projects-collapse");
  await expect(collapse).toContainText("Proyectos");
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(collapse).toHaveAttribute("aria-controls", "sidebar-list");
  await expect(page.getByTestId("conversation")).toHaveCount(1);

  await collapse.click();
  await expect(collapse).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("conversation")).toHaveCount(0);
  await expect(page.getByTestId("project-new")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("af.sidebar.proyectosPlegados"))).toBe("true");

  await collapse.click();
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("conversation")).toHaveCount(1);
});

test("«Opciones de vista» agrupa, filtra y se recuerda; «Crear nuevo proyecto» está disponible", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);

  await expect(page.getByTestId("new-project")).toBeEnabled();
  await expect(page.getByTestId("new-project")).toHaveAccessibleName("Crear nuevo proyecto");

  const options = page.getByTestId("view-options");
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await options.click();
  const menu = page.getByRole("menu", { name: "Opciones de vista" });
  await expect(menu).toBeVisible();
  await expect(options).toHaveAttribute("aria-expanded", "true");
  // Cada fila con submenú enseña su valor actual; «Marcar todo como visto» no tiene nada que hacer.
  await expect(page.getByTestId("view-group-by")).toContainText("Proyecto");
  await expect(page.getByTestId("view-sort-conversations")).toContainText("Última actividad");
  await expect(page.getByTestId("view-sort-projects")).toContainText("Nombre (A–Z)");
  await expect(page.getByTestId("view-mark-seen")).toBeDisabled();
  await page.getByTestId("view-group-by").click();
  await expect(page.getByTestId("view-group-by-project")).toHaveAttribute("aria-checked", "true");
  await capturar(page, "menu");

  // Sin agrupar, la cabecera pasa a «Conversaciones» y cada fila dice su proyecto.
  await page.getByTestId("view-group-by-none").click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("projects-collapse")).toContainText("Conversaciones");
  await expect(page.getByRole("heading", { name: "proyecto" })).toHaveCount(0);
  await expect(page.getByTestId("conversation")).toContainText("proyecto");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("af.sidebar.vista")).groupBy)).toBe("none");
  await capturar(page, "sin-agrupar");

  // Por estado hay secciones; con un filtro que no cumple nadie, se dice.
  await options.click();
  await page.getByTestId("view-group-by").click();
  await page.getByTestId("view-group-by-status").click();
  await expect(page.getByRole("heading", { name: "En reposo" })).toBeVisible();
  await options.click();
  await page.getByTestId("view-filter-blocked").click();
  await expect(page.getByTestId("view-filter-blocked")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(options).toBeFocused();
  await expect(page.getByTestId("conversation")).toHaveCount(0);
  await expect(page.getByText("Ninguna conversación coincide con el filtro")).toBeVisible();

  // Quitar el filtro y volver a agrupar por proyecto lo deja como estaba.
  await options.click();
  await page.getByTestId("view-filter-blocked").click();
  await page.getByTestId("view-group-by").click();
  await page.getByTestId("view-group-by-project").click();
  await expect(page.getByTestId("projects-collapse")).toContainText("Proyectos");
  await expect(page.getByTestId("conversation")).toHaveCount(1);
});
