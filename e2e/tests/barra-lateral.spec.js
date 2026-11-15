// H10-15 y AG-3: la franja de herramientas, la barra lateral plegable, asomada y redimensionable, la tarjeta
// de contenido, atrás y adelante, y la cabecera «Proyectos» con sus opciones de vista.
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

/** La caja de la tarjeta cuando ya no se mueve: sus márgenes siguen a la barra en 500 ms (motion.md). */
async function settledMain(page) {
  let last = null;
  await expect
    .poll(
      async () => {
        const box = await page.locator("main").boundingBox();
        const same = last !== null && JSON.stringify(box) === JSON.stringify(last);
        last = box;
        return same;
      },
      { intervals: [150] },
    )
    .toBe(true);
  return last;
}

/** Una conversación con un turno terminado, para que haya algo que listar. */
async function conversationDone(page) {
  await openConversation(page);
  await say(page, "hola");
  await expect(current(page)).not.toContainText("Nueva conversación");
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

test("plegar la barra lateral deja la franja como estaba y la tarjeta ocupa el resto", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);

  const toggle = page.getByTestId("toggle-sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAccessibleName("Mostrar u ocultar la barra lateral");
  // AG-4: el nombre y el atajo van en el tooltip, no en `title`.
  await expect(page.getByTestId("open-search")).toHaveAccessibleName("Buscar");
  await page.getByTestId("open-search").hover();
  await expect(page.getByRole("tooltip")).toHaveText("BuscarCtrl + K");
  await page.mouse.move(700, 400);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "AgentForge" })).toHaveCount(1);
  await expect(page.getByTestId("new-conversation")).toBeVisible();
  const logoBox = await page.getByTestId("logo").boundingBox();
  const mainBox = await settledMain(page);
  await expectWindowStructure(page, { sidebar: true });
  await capturar(page, "abierta");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  for (const id of ["new-conversation", "open-settings", "connection", "projects-collapse"]) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  // La franja no se mueve; la tarjeta pasa a 8 px del borde y gana el ancho de la barra.
  await expect(page.getByTestId("open-search")).toBeVisible();
  expect(await page.getByTestId("logo").boundingBox()).toEqual(logoBox);
  const closedMain = await settledMain(page);
  expect(Math.abs(closedMain.x - 8)).toBeLessThanOrEqual(1);
  expect(closedMain.width).toBeGreaterThan(mainBox.width + 200);
  expect(await page.evaluate(() => localStorage.getItem("af.sidebar.abierta"))).toBe("false");
  await expectWindowStructure(page, { sidebar: false });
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

/**
 * La estructura de la ventana (inventory.md, 1): franja de 40 px arriba; debajo, la barra de 275 px y la tarjeta
 * con 8 px de margen a la derecha y abajo, pegada a la barra o, plegada, a 8 px del borde. La miga y las acciones
 * van en la franja.
 */
async function expectWindowStructure(page, { sidebar }) {
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const toolbar = await page.getByTestId("toolbar").boundingBox();
  const main = await settledMain(page);
  // El escalado de la pantalla hace fraccionarias las medidas: 1 px de margen.
  const near = (a, b) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
  near(toolbar.y, 0);
  near(toolbar.height, 40);
  near(toolbar.width, viewport.width);
  near(main.y, 40);
  near(main.y + main.height, viewport.height - 8);
  near(main.x + main.width, viewport.width - 8);
  if (sidebar) {
    const aside = await page.locator("#sidebar").boundingBox();
    near(aside.x, 0);
    near(aside.y, 40);
    near(aside.width, 275);
    near(main.x, 276);
  } else {
    await expect(page.locator("#sidebar")).toHaveCount(0);
    near(main.x, 8);
  }
  if (await page.getByTestId("title").count()) {
    const title = await page.getByTestId("title").boundingBox();
    expect(title.y + title.height).toBeLessThanOrEqual(toolbar.height + 1);
    for (const id of ["open-tui", "open-terminal", "open-diff", "open-files", "open-browser"]) {
      const box = await page.getByTestId(id).boundingBox();
      near(box.height, 28);
      expect(Math.abs(box.y + box.height / 2 - 20)).toBeLessThanOrEqual(1);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width - 8 + 1);
    }
  }
}

test("sin conversación y con paneles abiertos, la tarjeta empieza bajo la franja", async () => {
  const { page } = await entorno.open();
  const toggle = page.getByTestId("toggle-sidebar");
  await toggle.click();
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  const empty = page.getByTestId("empty");
  await expect(empty).toBeVisible();
  await settledMain(page);
  const emptyBox = await empty.boundingBox();
  expect(emptyBox.y).toBeGreaterThanOrEqual(40 - 1);
  expect(emptyBox.x).toBeGreaterThanOrEqual(8 - 1);
  await expect(page.getByTestId("title")).toHaveCount(0);
  await toggle.click();

  await conversationDone(page);
  await toggle.click();
  await expectWindowStructure(page, { sidebar: false });

  // Con paneles en el lienzo (archivos y terminal) las pestañas quedan dentro de la tarjeta.
  await page.getByTestId("open-files").click();
  await expect(page.getByTestId("panel-tab").first()).toBeVisible();
  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("panel-tab")).toHaveCount(2);
  await expectWindowStructure(page, { sidebar: false });
  const tabs = await page.getByRole("tablist").first().boundingBox();
  expect(tabs.y).toBeGreaterThanOrEqual(40 - 1);

  // Con la barra a la vista, la miga sigue en la franja, sobre la tarjeta.
  await toggle.click();
  await expectWindowStructure(page, { sidebar: true });
  const main = await settledMain(page);
  const crumb = await page.getByTestId("crumb-project").boundingBox();
  expect(Math.abs(crumb.x - (main.x + 16))).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("crumb-project")).toHaveText("proyecto");
});

test("plegada, la barra se asoma al acercar el ratón al borde sin mover la tarjeta", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);
  await page.keyboard.press("Control+b");
  const main = await settledMain(page);

  await page.mouse.move(2, 300, { steps: 2 });
  const peek = page.getByTestId("sidebar-peek");
  await expect(peek).toBeVisible();
  await expect(peek.getByTestId("new-conversation")).toBeVisible();
  expect(await settledMain(page)).toEqual(main);
  expect(await page.getByTestId("toggle-sidebar").getAttribute("aria-expanded")).toBe("false");
  // Se elige desde ella como desde la barra.
  await peek.getByTestId("conversation").first().hover();

  await page.mouse.move(900, 300, { steps: 5 });
  await expect(peek).toHaveCount(0);
});

test("la barra se redimensiona con el ratón y con el teclado, y se recuerda", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);
  const sash = page.getByTestId("sidebar-resize");
  await expect(sash).toHaveAttribute("role", "separator");
  await expect(sash).toHaveAttribute("aria-valuenow", "275");
  const width = async () => (await page.locator("#sidebar").boundingBox()).width;

  const box = await sash.boundingBox();
  await page.mouse.move(box.x + box.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(340, 400, { steps: 6 });
  await page.mouse.up();
  expect(Math.abs((await width()) - 340)).toBeLessThanOrEqual(1);
  const main = await settledMain(page);
  expect(Math.abs(main.x - (await width()) - 1)).toBeLessThanOrEqual(1);

  await sash.focus();
  await page.keyboard.press("Enter");
  await expect(sash).toHaveAttribute("aria-valuenow", "275");
  await page.keyboard.press("ArrowRight");
  await expect(sash).toHaveAttribute("aria-valuenow", "283");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(sash).toHaveAttribute("aria-valuenow", "251");
  await page.keyboard.press("Home");
  await expect(sash).toHaveAttribute("aria-valuenow", "200");
  expect(await page.evaluate(() => localStorage.getItem("af.sidebar.ancho"))).toBe("200");
  await page.reload();
  await expect(page.getByTestId("sidebar-resize")).toHaveAttribute("aria-valuenow", "200");
});

test("atrás y adelante recorren las conversaciones que se han mirado", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);
  const back = page.getByTestId("go-back");
  const ahead = page.getByTestId("go-forward");
  await expect(back).toBeDisabled();
  await expect(ahead).toBeDisabled();
  const firstTitle = await page.getByTestId("title").textContent();

  await openConversation(page);
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  const secondTitle = await page.getByTestId("title").textContent();
  await expect(back).toBeEnabled();

  await back.click();
  await expect(page.getByTestId("title")).toHaveText(firstTitle);
  await expect(ahead).toBeEnabled();
  await ahead.click();
  await expect(page.getByTestId("title")).toHaveText(secondTitle);
  // Con el teclado: Alt + ← y Alt + →, y Ctrl + [ donde se escribe sin AltGr.
  await page.getByTestId("toolbar").click({ position: { x: 600, y: 20 } });
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.getByTestId("title")).toHaveText(firstTitle);
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.getByTestId("title")).toHaveText(secondTitle);
});

test("la flecha de la cabecera «Proyectos» pliega toda la lista", async () => {
  const { page } = await entorno.open();
  await conversationDone(page);
  const inWorkRow = page.getByTestId("in-work").getByTestId("conversation-row");
  await inWorkRow.hover();
  await inWorkRow.getByTestId("mark-done").click();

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
