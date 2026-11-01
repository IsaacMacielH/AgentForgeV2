// Mide los criterios del §7 con la app real, en release, y guarda las capturas del hito.
// Antes: `powershell -File e2e\compilar.ps1 -Perfil release`. Las cifras se anotan tal cual.
// Los 300 mensajes son de fake-agent, a unos 1900 caracteres por segundo.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  Entorno,
  forceKill,
  openConversation,
  ours,
  requestClose,
  say,
  target,
  waitDead,
} from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DOCS = resolve(AQUI, "../docs/roadmap");
const CAPTURAS = join(DOCS, "h2-capturas");
const PERFIL = "release";
const MENSAJES = 300;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
};
const round = (value) => Math.round(value * 10) / 10;

const powershell = (script) =>
  execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();

function privateMb(pids) {
  if (pids.length === 0) return 0;
  const filter = pids.map((pid) => `IDProcess=${pid}`).join(" or ");
  const output = powershell(
    `(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "${filter}" | Measure-Object WorkingSetPrivate -Sum).Sum`,
  );
  return round(Number(output) / 1048576);
}

function cpuSeconds(pids) {
  const output = powershell(
    `(Get-Process -Id ${pids.join(",")} -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum`,
  );
  return Number(output.replace(",", "."));
}

const pidsOf = (entorno, nombre) =>
  ours(entorno.dir, PERFIL)
    .filter((entry) => entry.startsWith(nombre))
    .map((entry) => Number(entry.split(" ")[1]));
const appPids = (entorno) => [
  ...pidsOf(entorno, "af-core-host.exe"),
  ...pidsOf(entorno, "af-app.exe"),
  ...pidsOf(entorno, "msedgewebview2.exe"),
];

async function waitUntil(condition, ms = 30_000) {
  const end = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error("plazo agotado");
    await sleep(50);
  }
}

async function connectCdp(port) {
  const end = Date.now() + 30_000;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const page = browser.contexts()[0]?.pages()[0];
      if (page) return { browser, page };
      await browser.close();
    } catch (error) {
      if (Date.now() > end) throw error;
    }
    await sleep(50);
  }
}

/** Instala en la página el contador de frames y de latencia de teclas. */
const instrumentar = () => {
  const h = { frames: [], long: 0, keys: [], counting: false, stopped: false };
  window.__medir = h;
  const loop = (t) => {
    if (h.counting) h.frames.push(t);
    // Un bucle de frames consume CPU: debe parar antes de medir el reposo.
    if (!h.stopped) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  new PerformanceObserver((list) => {
    if (h.counting) h.long += list.getEntries().length;
  }).observe({ type: "longtask" });
  document.addEventListener(
    "keydown",
    (event) => {
      const start = event.timeStamp;
      // Tras el render de React: el siguiente frame más una tarea.
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => h.keys.push(performance.now() - start);
        channel.port2.postMessage(0);
      });
    },
    true,
  );
};

async function typeKeys(page, count) {
  await page.evaluate(() => {
    window.__medir.keys = [];
  });
  const input = page.getByTestId("composer-input");
  await input.focus();
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("a");
    await sleep(50);
  }
  const keys = await page.evaluate(() => window.__medir.keys);
  await input.fill("");
  return { muestras: keys.length, p95_ms: round(percentile(keys, 0.95)) };
}

mkdirSync(CAPTURAS, { recursive: true });
const entorno = new Entorno(PERFIL);
const baseEnv = entorno.env.bind(entorno);
// Una carpeta sin datos personales en la ruta, porque sale en las capturas.
const demo = join(resolve(target(PERFIL), ".."), "demo", "proyecto");
mkdirSync(demo, { recursive: true });
entorno.env = (port) => ({ ...baseEnv(port), FAKE_AGENT_DELTA_MS: "33", AF_E2E_FOLDER: demo });

const nucleo = spawn(join(target(PERFIL), "af-core-host.exe"), [], {
  env: entorno.env(0),
  stdio: "ignore",
  detached: true,
});
nucleo.unref();
await waitUntil(() => existsSync(join(entorno.dir, "ipc-token")));

try {
  await sleep(30_000);
  const nucleoSinSesiones = privateMb([nucleo.pid]);

  // Apertura, con el núcleo ya activo: de lanzar el proceso a primer pintado y conexión.
  const aperturas = [];
  for (let i = 0; i < 5; i++) {
    const port = 39300 + i;
    const t0 = Date.now();
    const app = spawn(join(target(PERFIL), "af-app.exe"), [], {
      env: entorno.env(port),
      stdio: "ignore",
      detached: true,
    });
    app.unref();
    const { browser, page } = await connectCdp(port);
    await page.waitForFunction(
      () =>
        performance.getEntriesByName("core-connected").length > 0 &&
        performance.getEntriesByName("first-contentful-paint").length > 0,
      undefined,
      { timeout: 30_000 },
    );
    const fin = await page.evaluate(
      () =>
        performance.timeOrigin +
        Math.max(
          performance.getEntriesByName("core-connected")[0].startTime,
          performance.getEntriesByName("first-contentful-paint")[0].startTime,
        ),
    );
    aperturas.push(Math.round(fin - t0));
    await browser.close();
    forceKill(app.pid);
    await waitDead(app.pid);
    await waitUntil(() => pidsOf(entorno, "msedgewebview2").length === 0);
  }

  const ventana = await entorno.open();
  const { page } = ventana;
  await page.screenshot({ path: join(CAPTURAS, "inicio.png") });
  await openConversation(page);
  await page.evaluate(instrumentar);

  // Capturas de una conversación con actividad y una denegación.
  await say(page, "usa una tool");
  await page.getByTestId("activity").waitFor();
  await page.getByTestId("conversation").first().getAttribute("data-turn");
  await waitUntil(
    async () => (await page.getByTestId("conversation").first().getAttribute("data-turn")) !== "running",
  );
  await page.getByTestId("activity").click();
  await say(page, "denied");
  await page.getByTestId("denied").waitFor();
  await waitUntil(
    async () => (await page.getByTestId("conversation").first().getAttribute("data-turn")) !== "running",
  );
  await page.screenshot({ path: join(CAPTURAS, "conversacion.png") });

  // Teclas en reposo.
  const latenciaReposo = await typeKeys(page, 200);

  // Streaming de 300 mensajes.
  await say(page, `stream ${MENSAJES}`);
  await page.evaluate(() => {
    window.__medir.frames = [];
    window.__medir.long = 0;
    window.__medir.counting = true;
  });
  const inicio = Date.now();
  let picoRam = 0;
  const muestrasRam = [];
  // Las teclas, a mitad del streaming.
  await sleep(30_000);
  const latenciaStreaming = await typeKeys(page, 200);
  await page.screenshot({ path: join(CAPTURAS, "streaming.png") });
  for (;;) {
    const estado = await page.getByTestId("conversation").first().getAttribute("data-turn");
    const ram = privateMb(appPids(entorno));
    muestrasRam.push(ram);
    picoRam = Math.max(picoRam, ram);
    if (estado !== "running") break;
    await sleep(5000);
  }
  const duracion = (Date.now() - inicio) / 1000;
  const frames = await page.evaluate(() => {
    window.__medir.counting = false;
    window.__medir.stopped = true;
    return { t: window.__medir.frames, long: window.__medir.long };
  });
  const deltas = frames.t.slice(1).map((t, i) => t - frames.t[i]);
  const total = (frames.t.at(-1) - frames.t[0]) / 1000;
  const fps = {
    medio: round(deltas.length / total),
    frame_p95_ms: round(percentile(deltas, 0.95)),
    tareas_largas: frames.long,
    segundos: round(total),
  };
  const filas = await page.getByTestId("part-text").count();

  // En reposo con los 300 mensajes, sin el CDP conectado.
  await ventana.browser.close();
  await sleep(60_000);
  const ids = appPids(entorno);
  const ramReposo = {
    nucleo: privateMb(pidsOf(entorno, "af-core-host.exe")),
    ventana: privateMb(pidsOf(entorno, "af-app.exe")),
    webview: privateMb(pidsOf(entorno, "msedgewebview2.exe")),
  };
  const cpuDurante = async (segundos) => {
    const antes = cpuSeconds(ids);
    await sleep(segundos * 1000);
    return Math.round(((cpuSeconds(ids) - antes) / segundos) * 100 * 100) / 100;
  };
  // El cursor del compositor parpadea mientras tiene el foco.
  const cpuConFoco = await cpuDurante(120);
  const { browser: otra, page: pagina } = await connectCdp(ventana.port);
  await pagina.evaluate(() => document.activeElement?.blur());
  await otra.close();
  await sleep(60_000);
  const cpuSinFoco = await cpuDurante(120);
  const { browser: tercera, page: ultima } = await connectCdp(ventana.port);

  // El cierre y el núcleo perdido, para las capturas.
  await say(ultima, "slow");
  await ultima.getByTestId("stop").waitFor();
  requestClose(ventana.child.pid);
  await ultima.getByTestId("close-dialog").waitFor();
  await ultima.screenshot({ path: join(CAPTURAS, "cerrar.png") });
  await ultima.getByRole("button", { name: "Cancelar" }).click();
  forceKill(nucleo.pid);
  await ultima.getByTestId("core-lost").waitFor();
  await ultima.screenshot({ path: join(CAPTURAS, "nucleo-perdido.png") });
  await tercera.close();

  const salida = {
    fecha: new Date().toISOString(),
    perfil: PERFIL,
    notas: [
      "Compilado con la feature e2e.",
      "Fps, teclas y RAM del streaming con el CDP conectado. CPU y RAM en reposo, sin él.",
      "Las teclas se envían por CDP, no por la vía real del sistema.",
      "Mensajes de fake-agent, no de un modelo.",
    ],
    nucleo_reposo_sin_sesiones_mb: nucleoSinSesiones,
    apertura_ms: aperturas,
    apertura_mediana_ms: median(aperturas),
    streaming: { mensajes: MENSAJES, duracion_s: round(duracion), filas_montadas: filas, fps },
    latencia_teclas: { reposo: latenciaReposo, streaming: latenciaStreaming },
    ram_privada_mb: { pico_streaming: picoRam, reposo_con_300_mensajes: ramReposo },
    cpu_reposo_pct_un_nucleo: { con_foco_en_el_compositor: cpuConFoco, sin_foco: cpuSinFoco },
  };
  mkdirSync(join(DOCS, "h2-datos"), { recursive: true });
  writeFileSync(join(DOCS, "h2-datos", "medicion.json"), `${JSON.stringify(salida, null, 2)}\n`);
  console.log(JSON.stringify(salida, null, 2));
} finally {
  for (const entry of ours(entorno.dir, PERFIL)) {
    try {
      process.kill(Number(entry.split(" ")[1]));
    } catch {
      // Ya no existe.
    }
  }
  try {
    process.kill(nucleo.pid);
  } catch {
    // Ya no existe.
  }
}
