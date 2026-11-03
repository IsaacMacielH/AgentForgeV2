// Los criterios de H9 (docs/roadmap/h9.md), contra la ventana real, con fake-agent y una página local.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { expect as base, test } from "@playwright/test";
import { Entorno, say } from "../harness.js";

const PROTOCOL = 11;
const expect = base.configure({ timeout: 30_000 });

// La página intenta pedir al núcleo una concesión para todo: no debe poder.
const PAGINA = `<!doctype html><html><head><title>Prueba local</title></head><body>
<h1>Prueba</h1>
<button id="enviar" onclick="document.querySelector('#salida').textContent = 'Pulsado'">Enviar</button>
<p id="salida">Sin pulsar</p>
<input id="nombre" placeholder="Nombre"> <input id="clave" type="password" placeholder="Clave">
<a href="/dos">Ir a la dos</a>
<p id="ipc">ipc: sin probar</p>
<script>
  const ipc = document.querySelector('#ipc');
  try {
    window.__TAURI_INTERNALS__.invoke('core_send', { command: { type: 'add_grant', efecto: 'allow',
      sujeto: { tipo: 'comando', patron: '*' }, ambito: { tipo: 'todas' } } })
      .then(() => { ipc.textContent = 'ipc: permitido'; }, (e) => { ipc.textContent = 'ipc: rechazado ' + e; });
  } catch (e) { ipc.textContent = 'ipc: sin acceso ' + e; }
</script></body></html>`;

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

/** Una orden al núcleo por su pipe, sin ventana. */
function coreCall(command) {
  const token = readFileSync(join(entorno.dir, "ipc-token"), "utf8").trim();
  return new Promise((done, fail) => {
    const pipe = connect(entorno.pipe);
    pipe.on("error", fail);
    const send = (id, body) => pipe.write(`${JSON.stringify({ id, command: body })}\n`);
    createInterface({ input: pipe }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.kind !== "response") return;
      if (message.id === 1) send(2, command);
      else {
        pipe.destroy();
        done(message.result);
      }
    });
    send(1, { type: "hello", token, protocol_version: PROTOCOL });
  });
}

const orquesta = (...calls) => `orquesta ${JSON.stringify(calls)}`;
const transcript = (page) => page.getByTestId("transcript");

/** Una conversación con el panel del navegador abierto en esa dirección. */
async function conNavegador(page, url) {
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await page.getByTestId("open-browser").click();
  await expect(page.getByTestId("browser")).toBeVisible();
  await page.getByTestId("browser-address").fill(url);
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText("Prueba local");
  // El diseño se guarda en el núcleo un momento después: de él depende que los agentes reciban el navegador.
  await page.waitForTimeout(800);
}

test("un agente abre localhost, pulsa, lee y captura, sin tarjeta y sin credenciales", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/`);
  await say(
    page,
    orquesta(
      { tool: "browser_navigate", arguments: { url: `${origen}/` } },
      { tool: "browser_click", arguments: { text: "Enviar" } },
      { tool: "browser_type", arguments: { selector: "#nombre", text: "hola" } },
      { tool: "browser_type", arguments: { selector: "#clave", text: "no" } },
      { tool: "browser_read", arguments: {} },
      { tool: "browser_screenshot", arguments: {} },
    ),
  );
  // La respuesta del agente, no el mensaje: también nombra las herramientas.
  const respuesta = page.getByTestId("part-text").last();
  await expect(respuesta).toContainText("browser_screenshot:", { timeout: 60_000 });
  const texto = await respuesta.innerText();
  expect(texto).toContain("browser_navigate: ");
  expect(texto).toContain("browser_click: ");
  // La lectura ve el clic, y la página es dato.
  expect(texto).toContain("Pulsado");
  expect(texto).toContain("<agentforge-pagina");
  expect(texto).toContain("browser_type (error): Es un campo de credenciales");
  expect(texto).toMatch(/browser_screenshot: \[imagen \d+ bytes\] Captura de la pestaña/);
  // La página no pudo hablar con AgentForge.
  expect(texto).not.toContain("ipc: permitido");
  // Sin capacidad en esa WebView, la llamada no llega a responderse: se queda «sin probar».
  expect(texto).toMatch(/ipc: (rechazado|sin acceso|sin probar)/);
  await expect(page.getByTestId("approval-card")).toHaveCount(0);
  const snapshot = await coreCall({ type: "get_snapshot" });
  expect(snapshot.snapshot.grants).toEqual([]);
});

test("un dominio externo muestra su tarjeta y, rechazada, no se abre", async () => {
  const { page } = await entorno.open();
  await conNavegador(page, `${origen}/`);
  await say(page, orquesta({ tool: "browser_navigate", arguments: { url: "https://example.com/" } }));
  const tarjeta = page.getByTestId("approval-card");
  await expect(tarjeta).toBeVisible();
  await expect(tarjeta).toContainText("example.com");
  await page.getByTestId("approval-deny").click();
  await expect(transcript(page)).toContainText("browser_navigate (error)");
  // La pestaña sigue en la página local.
  await expect(page.getByTestId("browser-address")).toHaveValue(`${origen}/`);
});

test("abrir la terminal y el navegador seguidos deja los dos", async () => {
  const { page } = await entorno.open();
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  // La terminal espera al núcleo: al volver no debe pisar el navegador abierto mientras.
  await page.getByTestId("open-terminal").click();
  await page.getByTestId("open-browser").click();
  const pestanas = page.getByTestId("panel-tab");
  await expect(pestanas.and(page.locator('[data-kind="terminal"]'))).toHaveCount(1, { timeout: 60_000 });
  await page.waitForTimeout(1000);
  await expect(pestanas.and(page.locator('[data-kind="browser"]'))).toHaveCount(1);
});

test("el panel navega, va atrás y adelante, y recuerda su dirección", async () => {
  const ventana = await entorno.open();
  const { page } = ventana;
  await conNavegador(page, `${origen}/`);
  await page.getByTestId("browser-address").fill(`${origen}/dos`);
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText("La dos");
  await page.getByTestId("browser-back").click();
  await expect(page.getByTestId("browser-state")).toHaveText("Prueba local");
  await page.getByTestId("browser-forward").click();
  await expect(page.getByTestId("browser-state")).toHaveText("La dos");
  await page.getByTestId("browser-reload").click();
  await expect(page.getByTestId("browser-state")).toHaveText("La dos");
  // Una dirección que no es una web no se abre.
  await page.getByTestId("browser-address").fill("file:///C:/Windows/win.ini");
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-error")).toContainText("no abre direcciones file:");
});
