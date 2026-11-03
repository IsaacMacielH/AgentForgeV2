// El escenario Q21 con la app real, en release (H9-05): ventana, núcleo y un panel de navegador con una
// página normal, con 300 mensajes y una terminal abiertos. Tope: 1000 MB de memoria privada. Las CLIs no
// cuentan. Antes: `powershell -File e2e\compilar.ps1 -Perfil release`.
//
// node medir-q21.mjs [url]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { Entorno, ours, say } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DOCS = resolve(AQUI, "../docs/roadmap");
const PERFIL = "release";
const MENSAJES = 300;
const URL = process.argv[2] ?? "https://es.wikipedia.org/wiki/WebView";
const TOPE_MB = 1000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const round = (value) => Math.round(value * 10) / 10;

const powershell = (script) =>
  execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();

/** Memoria privada en uso (WorkingSetPrivate), como en H0 y H2. */
function privateMb(pids) {
  if (pids.length === 0) return 0;
  const filter = pids.map((pid) => `IDProcess=${pid}`).join(" or ");
  const output = powershell(
    `(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "${filter}" | Measure-Object WorkingSetPrivate -Sum).Sum`,
  );
  return round(Number(output) / 1048576);
}

/** Los procesos de la app, por grupo. El navegador es el de la carpeta `navegador`. */
function grupos(entorno) {
  const lista = ours(entorno.dir, PERFIL).map((entry) => {
    const [nombre, pid] = entry.split(" ");
    return { nombre, pid: Number(pid) };
  });
  const navegador = new Set(
    powershell(
      `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${join(entorno.dir, "navegador").replaceAll("'", "''")}') } | ForEach-Object { $_.ProcessId }`,
    )
      .split(/\r?\n/)
      .filter(Boolean)
      .map(Number),
  );
  const de = (filtro) => lista.filter(filtro).map((proceso) => proceso.pid);
  return {
    nucleo: de((p) => p.nombre === "af-core-host.exe"),
    ventana: de((p) => p.nombre === "af-app.exe"),
    interfaz: de((p) => p.nombre === "msedgewebview2.exe" && !navegador.has(p.pid)),
    navegador: de((p) => p.nombre === "msedgewebview2.exe" && navegador.has(p.pid)),
  };
}

function medir(entorno) {
  const pids = grupos(entorno);
  const mb = Object.fromEntries(Object.entries(pids).map(([nombre, lista]) => [nombre, privateMb(lista)]));
  const total = round(Object.values(mb).reduce((a, b) => a + b, 0));
  return { ...mb, total, procesos_navegador: pids.navegador.length };
}

async function conectar(port) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  return { browser, page: browser.contexts()[0].pages()[0] };
}

const entorno = new Entorno(PERFIL);
const base = entorno.env.bind(entorno);
entorno.env = (port) => ({ ...base(port), FAKE_AGENT_DELTA_MS: "1" });
try {
  const ventana = await entorno.open();
  const { page } = ventana;
  await page.getByTestId("new-conversation").click();
  await page.getByTestId("composer-input").waitFor({ timeout: 60_000 });
  await say(page, `stream ${MENSAJES}`);
  await page.waitForFunction(
    () => document.querySelector('[data-testid="conversation"][aria-current="true"]')?.getAttribute("data-turn") === "idle",
    undefined,
    { timeout: 600_000, polling: 1000 },
  );
  await page.getByTestId("open-terminal").click();
  // El navegador, después: el último que se abre queda delante.
  await page.locator('[data-testid="panel-tab"][data-kind="terminal"]').waitFor({ timeout: 60_000 });
  await page.getByTestId("open-browser").click();
  await page.getByTestId("browser-address").fill(URL);
  await page.getByTestId("browser-address").press("Enter");
  await page.waitForFunction(
    () => {
      const state = document.querySelector('[data-testid="browser-state"]');
      return state && state.getAttribute("data-loading") === "false" && state.textContent;
    },
    undefined,
    { timeout: 120_000, polling: 500 },
  );
  const titulo = await page.getByTestId("browser-state").textContent();
  mkdirSync(join(DOCS, "h9-capturas"), { recursive: true });
  await page.screenshot({ path: join(DOCS, "h9-capturas", "q21-interfaz.png") });

  // En reposo, sin el CDP conectado: es como se usa.
  await ventana.browser.close();
  await sleep(60_000);
  const unaPestana = medir(entorno);

  // Con una segunda pestaña delante, la primera se suspende.
  const { browser: otra, page: pagina } = await conectar(ventana.port);
  const panelMb = await pagina.getByTestId("browser-memory").textContent().catch(() => null);
  await pagina.getByTestId("open-browser").click();
  await pagina.getByTestId("browser-address").last().fill(URL);
  await pagina.getByTestId("browser-address").last().press("Enter");
  await sleep(15_000);
  await otra.close();
  await sleep(60_000);
  const dosPestanas = medir(entorno);

  const salida = {
    fecha: new Date().toISOString(),
    perfil: PERFIL,
    pagina: URL,
    titulo,
    tope_mb: TOPE_MB,
    notas: [
      "Memoria privada en uso (WorkingSetPrivate), tras un minuto en reposo y sin el CDP conectado.",
      "Compilado con la feature e2e. Mensajes de fake-agent, no de un modelo. Las CLIs no cuentan (Q21).",
      "«interfaz» son los procesos WebView2 de la interfaz; «navegador», los del perfil del navegador.",
    ],
    una_pestana: unaPestana,
    cumple: unaPestana.total <= TOPE_MB,
    memoria_que_muestra_el_panel: panelMb,
    dos_pestanas_una_suspendida: dosPestanas,
  };
  mkdirSync(join(DOCS, "h9-datos"), { recursive: true });
  writeFileSync(join(DOCS, "h9-datos", "q21.json"), `${JSON.stringify(salida, null, 2)}\n`);
  console.log(JSON.stringify(salida, null, 2));
} finally {
  entorno.dispose();
}
