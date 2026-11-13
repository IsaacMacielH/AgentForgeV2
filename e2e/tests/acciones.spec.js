// OC-11: las acciones de proyecto se crean en Ajustes → Proyectos y se lanzan o se detienen desde la cabecera.
// En estas pruebas la terminal es fake-agent: devuelve lo que se le escribe, así que se ve el comando de la acción.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, openSettings } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const pantalla = (page, id) => page.evaluate((terminal) => window.__afTerminalText(terminal), id);
const menu = (page) => page.getByRole("menu", { name: "Acciones del proyecto" });

/** Crea la acción «Saludo» en el proyecto de la conversación abierta y cierra Ajustes. */
async function crearSaludo(page) {
  await openSettings(page, "proyectos");
  await page.getByTestId("action-new").click();
  await page.getByTestId("action-name").fill("Saludo");
  await page.getByTestId("action-command").fill("echo hola-accion");
  await page.getByTestId("action-save").click();
  await expect(page.getByTestId("action-dialog")).toHaveCount(0);
  await expect(page.getByTestId("action-row")).toHaveAttribute("data-name", "Saludo");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);
}

/** Lanza «Saludo» desde la cabecera y devuelve el id de su terminal, ya con el comando en pantalla. */
async function lanzarSaludo(page) {
  await page.getByTestId("actions-button").click();
  await menu(page).getByRole("menuitem", { name: "Saludo" }).click();
  const terminal = page.getByTestId("terminal");
  await expect(terminal).toBeVisible();
  const id = await terminal.getAttribute("data-terminal");
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain("hola-accion");
  return id;
}

test("una acción creada en Ajustes se lanza desde la cabecera", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await crearSaludo(page);
  await lanzarSaludo(page);
});

test("en marcha, el menú ofrece detenerla", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await crearSaludo(page);
  await lanzarSaludo(page);

  await page.getByTestId("actions-button").click();
  const detener = menu(page).getByRole("menuitem", { name: "Detener Saludo" });
  await expect(detener).toBeVisible();
  await detener.click();
  await expect(page.getByTestId("terminal")).toHaveCount(0);
});

test("sin acciones no hay botón", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await expect(page.getByTestId("open-terminal")).toBeVisible();
  await expect(page.getByTestId("actions-button")).toHaveCount(0);
});
