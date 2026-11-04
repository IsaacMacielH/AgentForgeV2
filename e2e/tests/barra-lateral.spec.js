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
