// Las herramientas de la barra del navegador (OC-24): zoom, sugerencias de direcciones visitadas, recarga sin
// caché y borrar cookies, contra la ventana real, con fake-agent y una página local.
import { createServer } from "node:http";
import { expect as base, test } from "@playwright/test";
import { Entorno, newConversation } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

const PAGINA = `<!doctype html><html><head><title>Prueba local</title></head><body>
<h1>Prueba</h1>
<a href="/dos">Ir a la dos</a>
</body></html>`;

let entorno;
let servidor;
let origen;

test.beforeEach(async () => {
  entorno = new Entorno();
  servidor = createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(request.url === "/dos" ? "<title>La dos</title><p>Segunda página</p>" : PAGINA);
  });
  await new Promise((done) => servidor.listen(0, "127.0.0.1", done));
  origen = `http://127.0.0.1:${servidor.address().port}`;
});

test.afterEach(async () => {
  entorno.dispose();
  await new Promise((done) => servidor.close(done));
});

/** Una conversación con el panel del navegador abierto en esa dirección. */
async function conNavegador(page, url) {
  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await page.getByTestId("open-browser").click();
  await expect(page.getByTestId("browser")).toBeVisible();
  await page.getByTestId("browser-address").fill(url);
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText("Prueba local");
}

/** Escribe una dirección en la barra y la abre. */
async function ir(page, url, titulo) {
  await page.getByTestId("browser-address").fill(url);
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText(titulo);
}

test("el zoom cambia y vuelve", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/`);
  const zoom = page.getByTestId("browser-zoom");
  await expect(zoom).toHaveText("100 %");
  await page.getByTestId("browser-zoom-in").click();
  await expect(zoom).toHaveText("110 %");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("browser-error")).toHaveCount(0);
  await zoom.click();
  await expect(zoom).toHaveText("100 %");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("browser-error")).toHaveCount(0);
});

test("una dirección visitada se sugiere", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/`);
  await ir(page, `${origen}/dos`, "La dos");
  // Se vuelve a la primera, para que elegir la sugerencia se note.
  await ir(page, `${origen}/`, "Prueba local");
  const direccion = page.getByTestId("browser-address");
  await direccion.fill("");
  await direccion.pressSequentially("dos");
  const sugerencia = page.getByTestId("browser-suggestion");
  await expect(sugerencia).toHaveCount(1);
  await expect(sugerencia).toContainText("La dos");
  await expect(sugerencia).toContainText(`${origen}/dos`);
  await direccion.press("ArrowDown");
  await expect(sugerencia).toHaveAttribute("aria-selected", "true");
  await direccion.press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText("La dos");
  await expect(direccion).toHaveValue(`${origen}/dos`);
  await expect(page.getByTestId("browser-suggestion")).toHaveCount(0);
});

test("recargar sin caché y borrar cookies no fallan", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/`);
  await page.getByTestId("browser-hard-reload").click();
  await expect(page.getByTestId("browser-state")).toHaveText("Prueba local");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("browser-error")).toHaveCount(0);
  await page.getByTestId("browser-more").click();
  await page.getByTestId("browser-clear-cookies").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Cookies borradas" })).toBeVisible();
  await expect(page.getByTestId("browser-error")).toHaveCount(0);
});
