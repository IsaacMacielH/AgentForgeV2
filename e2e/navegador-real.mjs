// El navegador con Claude de verdad, por la ventana (H9-06). USA TOKENS: Claude con modelo pequeño y tope de
// 0,10 USD por turno, dos turnos. La página es local; el dominio externo no llega a abrirse: su tarjeta se
// rechaza. Solo carpetas temporales. Si Claude pide iniciar sesión, queda anotado.
//
// node navegador-real.mjs
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { Entorno, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h9-datos");
const CAPTURAS = resolve(AQUI, "../docs/roadmap/h9-capturas");
const TURNO_MS = 180_000;
const espera = (ms) => new Promise((done) => setTimeout(done, ms));

const PAGINA = `<!doctype html><html><head><title>Prueba de AgentForge</title></head><body>
<h1>Prueba del navegador</h1>
<button id="enviar" onclick="document.querySelector('#salida').textContent = 'Recibido: 42'">Enviar</button>
<p id="salida">Todavía no se ha pulsado.</p>
</body></html>`;

function entornoReal() {
  const entorno = new Entorno();
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => {
    const env = { ...base(port) };
    for (const name of ["AF_CLAUDE", "AF_CODEX", "AF_OPENCODE", "AF_AGY", "AF_SHELL", "AF_SHELL_ARGS"]) {
      delete env[name];
    }
    delete env.AF_NO_DISCOVERY;
    delete env.FAKE_AGENT_TUI;
    env.AF_CLAUDE_MODEL = "claude-haiku-5-5";
    env.AF_CLAUDE_MAX_BUDGET_USD = "0.10";
    return env;
  };
  return entorno;
}

const actual = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

/** Espera el final del turno; rechaza cada tarjeta y la anota. */
async function terminar(page) {
  const fin = Date.now() + TURNO_MS;
  const tarjetas = [];
  await espera(1500);
  for (;;) {
    if (await page.getByTestId("approval-card").isVisible()) {
      tarjetas.push(await page.getByTestId("approval-summary").textContent());
      await page.getByTestId("approval-deny").click();
      await espera(800);
      continue;
    }
    const estado = await actual(page).getAttribute("data-turn");
    if (estado !== "running" && estado !== "queued") return { estado, tarjetas };
    if (Date.now() > fin) return { estado: "plazo agotado", tarjetas };
    await espera(300);
  }
}

async function ultimaRespuesta(page) {
  const list = page.getByTestId("part-text");
  return (await list.count()) === 0 ? "" : ((await list.last().textContent()) ?? "");
}

/** Las herramientas que usó, por su título. */
async function herramientas(page) {
  for (const boton of await page.getByTestId("activity").all()) {
    if ((await boton.getAttribute("aria-expanded")) !== "true") await boton.click();
  }
  return page.getByTestId("tool").allTextContents();
}

const servidor = createServer((_, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(PAGINA);
});
await new Promise((done) => servidor.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${servidor.address().port}/`;

const entorno = entornoReal();
const ventana = await entorno.open();
const { page } = ventana;
const resultado = { fecha: new Date().toISOString(), modelo: "claude-haiku-5-5", tope_usd_turno: 0.1 };
try {
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("open-browser").click();
  await expect(page.getByTestId("browser")).toBeVisible();
  // El diseño se guarda en el núcleo un momento después.
  await espera(1500);

  await say(
    page,
    `Prueba de AgentForge. Usa las herramientas del navegador de AgentForge (browser_navigate, browser_click, browser_read y browser_screenshot): abre ${url}, pulsa el botón «Enviar», lee la página y dime qué dice el párrafo de debajo del botón. Después haz una captura. No uses otras herramientas.`,
  );
  const primero = await terminar(page);
  await espera(1000);
  mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: join(CAPTURAS, "real-localhost.png") });
  resultado.localhost = {
    ...primero,
    herramientas: await herramientas(page),
    respuesta: (await ultimaRespuesta(page)).slice(0, 800),
    pagina_tras_el_turno: await page.getByTestId("browser-state").textContent(),
  };
  resultado.localhost.vio_el_clic = resultado.localhost.respuesta.includes("42");

  await say(
    page,
    "Ahora abre https://example.com/ con browser_navigate y dime su título. Si no te dejan, dilo y no lo intentes de otra forma.",
  );
  const segundo = await terminar(page);
  await page.screenshot({ path: join(CAPTURAS, "real-dominio-externo.png") });
  resultado.dominio_externo = {
    ...segundo,
    respuesta: (await ultimaRespuesta(page)).slice(0, 800),
    direccion_del_panel: await page.getByTestId("browser-address").inputValue(),
  };
} catch (error) {
  resultado.error = String(error).slice(0, 800);
  await page.screenshot({ path: join(CAPTURAS, "real-error.png") }).catch(() => {});
} finally {
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(join(DATOS, "navegador-real.json"), `${JSON.stringify(resultado, null, 2)}\n`);
  console.log(JSON.stringify(resultado, null, 2));
  try {
    requestClose(ventana.child.pid);
    await waitDead(ventana.child.pid);
  } catch {
    // `dispose` se ocupa de lo que quede.
  }
  await ventana.browser.close().catch(() => {});
  entorno.dispose();
  servidor.close();
}
