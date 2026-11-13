// OC-12: el navegador en blanco lista los servidores que escuchan en la máquina, y la terminal de una acción
// con «abrir la dirección» abre el navegador sola. En estas pruebas la terminal es fake-agent: devuelve lo que
// se le escribe, así que el comando de la acción ya trae la dirección.
import { createServer } from "node:http";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, openSettings } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;
let servidor;
let puerto;

test.beforeEach(async () => {
  entorno = new Entorno();
  servidor = createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><title>Servidor de prueba</title><p>hola</p>");
  });
  await new Promise((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  puerto = servidor.address().port;
});

test.afterEach(async () => {
  entorno.dispose();
  servidor.closeAllConnections();
  await new Promise((resolve) => servidor.close(resolve));
});

const pestanas = (page) => page.getByTestId("panel-tab");

test("el navegador vacío lista el puerto y lo abre", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("open-browser").click();
  await expect(page.getByTestId("browser")).toBeVisible();

  const vacio = page.getByTestId("browser-empty");
  await expect(vacio).toBeVisible();
  await expect(vacio).toContainText("Servidores en marcha");
  // El servidor es de Playwright, no de la carpeta del proyecto: está entre los otros.
  const otros = page.getByTestId("dev-servers-others");
  await expect(otros).toBeVisible();
  await otros.click();
  const fila = page.locator(`[data-testid="dev-server"][data-port="${puerto}"]`);
  await expect(fila).toBeVisible();
  await expect(fila).toContainText(`localhost:${puerto}`);
  await fila.click();

  await expect(page.getByTestId("browser-address")).toHaveValue(new RegExp(`localhost:${puerto}`));
  await expect(page.getByTestId("browser-state")).toHaveText("Servidor de prueba");
  await expect(vacio).toHaveCount(0);
});

test("una acción con abrir la dirección abre el navegador sola", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await openSettings(page, "proyectos");
  await page.getByTestId("action-new").click();
  await page.getByTestId("action-name").fill("Servidor");
  await page.getByTestId("action-command").fill(`echo http://localhost:${puerto}/`);
  await page.getByTestId("action-open-url").click();
  await expect(page.getByTestId("action-open-url")).toBeChecked();
  await page.getByTestId("action-save").click();
  await expect(page.getByTestId("action-dialog")).toHaveCount(0);
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await page.getByTestId("actions-button").click();
  await page.getByRole("menu", { name: "Acciones del proyecto" }).getByRole("menuitem", { name: "Servidor" }).click();
  await expect(pestanas(page).and(page.locator('[data-kind="terminal"]'))).toHaveCount(1);

  await expect(page.getByTestId("browser")).toBeVisible();
  await expect(page.getByTestId("browser-address")).toHaveValue(`http://localhost:${puerto}/`);
  await expect(page.getByTestId("browser-state")).toHaveText("Servidor de prueba");
  // Una sola vez por terminal: no aparece un segundo navegador.
  await page.waitForTimeout(1000);
  await expect(pestanas(page).and(page.locator('[data-kind="browser"]'))).toHaveCount(1);
});
