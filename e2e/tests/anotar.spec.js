// Fase OC-40: anotar la página del navegador y adjuntarlo al mensaje, contra la ventana real, con fake-agent y
// una página local. Playwright no puede pulsar dentro de la página del navegador (es otra WebView, con su propio
// perfil): la página se pulsa a sí misma en cuanto aparece la capa de anotar.
import { createServer } from "node:http";
import { expect as base, test } from "@playwright/test";
import { Entorno, newConversation } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

// Cada 200 ms busca la capa de anotar y, cuando existe, la pulsa en el centro de «Enviar».
const PULSAR = `<script>
  const busca = setInterval(() => {
    const capa = document.querySelector("[data-af-anotar]");
    if (!capa) return;
    clearInterval(busca);
    const caja = document.querySelector("#enviar").getBoundingClientRect();
    const clientX = caja.left + caja.width / 2;
    const clientY = caja.top + caja.height / 2;
    for (const tipo of ["mousemove", "click"]) {
      capa.dispatchEvent(new MouseEvent(tipo, { bubbles: true, clientX, clientY }));
    }
  }, 200);
</script>`;

const pagina = (titulo, script) => `<!doctype html><html><head><title>${titulo}</title></head><body>
<h1>Prueba</h1>
<button id="enviar">Enviar</button>
${script}</body></html>`;

let entorno;
let servidor;
let origen;

test.beforeEach(async () => {
  entorno = new Entorno();
  servidor = createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    // «/quieta» es la misma página sin el script: nadie la pulsa.
    response.end(request.url === "/quieta" ? pagina("Prueba quieta", "") : pagina("Prueba local", PULSAR));
  });
  await new Promise((done) => servidor.listen(0, "127.0.0.1", done));
  origen = `http://127.0.0.1:${servidor.address().port}`;
});

test.afterEach(async () => {
  entorno.dispose();
  await new Promise((done) => servidor.close(done));
});

/** Una conversación con el panel del navegador abierto en esa dirección. */
async function conNavegador(page, url, titulo) {
  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await page.getByTestId("open-browser").click();
  await expect(page.getByTestId("browser")).toBeVisible();
  await page.getByTestId("browser-address").fill(url);
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText(titulo);
}

test("un elemento señalado se adjunta con su captura", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/`, "Prueba local");
  await page.getByTestId("browser-annotate").click();
  await expect(page.getByTestId("browser-annotate")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("annotate-bar")).toBeVisible();
  await expect(page.getByTestId("annotate-summary")).toContainText("button");
  await page.getByTestId("annotate-note").fill("más redondo");
  await page.getByTestId("annotate-attach").click();
  await expect(page.getByTestId("annotate-bar")).toHaveCount(0);
  await expect(page.getByText("Anotación añadida al mensaje")).toBeVisible();
  const campo = page.getByTestId("composer-input");
  await expect(campo).toHaveValue(/Sobre la página/);
  const texto = await campo.inputValue();
  expect(texto).toContain("#enviar");
  expect(texto).toContain("más redondo");
  await expect(page.getByTestId("attachment")).toHaveCount(1);
});

test("cancelar no deja nada", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/quieta`, "Prueba quieta");
  await page.getByTestId("browser-annotate").click();
  await expect(page.getByTestId("annotate-bar")).toBeVisible();
  await page.getByTestId("annotate-cancel").click();
  await expect(page.getByTestId("annotate-bar")).toHaveCount(0);
  await expect(page.getByTestId("browser-annotate")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("composer-input")).toHaveValue("");
  await expect(page.getByTestId("attachment")).toHaveCount(0);
});
