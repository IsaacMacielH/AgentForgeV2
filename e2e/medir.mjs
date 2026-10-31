// Mide el núcleo en reposo y la apertura de la ventana, y guarda las capturas del hito.
// Antes: `powershell -File e2e\compilar.ps1 -Perfil release`. Las cifras se anotan tal cual.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { Entorno, forceKill, ours, startTicker, target, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DOCS = resolve(AQUI, "../docs/roadmap");
const PERFIL = "release";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const REPETICIONES = 5;

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Espacio de trabajo privado, en MB, de cada proceso con ese pid. */
function privateMb(pids) {
  const filter = pids.map((pid) => `IDProcess=${pid}`).join(" or ");
  const output = execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "${filter}" | Measure-Object WorkingSetPrivate -Sum).Sum`,
    ],
    { encoding: "utf8" },
  );
  return Math.round((Number(output.trim()) / 1048576) * 10) / 10;
}

const pidsOf = (entorno, nombre) =>
  ours(entorno.dir, PERFIL)
    .filter((entry) => entry.startsWith(nombre))
    .map((entry) => Number(entry.split(" ")[1]));

async function waitUntil(condition, ms = 20_000) {
  const end = Date.now() + ms;
  while (!condition()) {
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

const entorno = new Entorno(PERFIL);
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
  for (let i = 0; i < REPETICIONES; i++) {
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

  // RAM con la ventana abierta y una sesión, en reposo; y las capturas.
  const capturas = join(DOCS, "h1-capturas");
  mkdirSync(capturas, { recursive: true });
  const ventana = await entorno.open();
  const { page } = ventana;
  await page.setViewportSize({ width: 1100, height: 720 }).catch(() => {});
  await page.screenshot({ path: join(capturas, "vacio.png") });
  const agente = await startTicker(page);
  await page.getByTestId("input").fill("hola");
  await page.getByTestId("input").press("Enter");
  await page.getByTestId("output").getByText("echo: hola").waitFor();
  await page.screenshot({ path: join(capturas, "sesion.png") });
  await sleep(20_000);
  const grupos = {
    nucleo: privateMb([nucleo.pid]),
    ventana: privateMb(pidsOf(entorno, "af-app.exe")),
    webview: privateMb(pidsOf(entorno, "msedgewebview2")),
    fake_agent_no_cuenta: privateMb([agente]),
  };

  execFileSync("powershell", [
    "-NoProfile",
    "-Command",
    `[void](Get-Process -Id ${ventana.child.pid}).CloseMainWindow()`,
  ]);
  await page.getByTestId("close-dialog").waitFor();
  await page.screenshot({ path: join(capturas, "cerrar.png") });
  await page.getByRole("button", { name: "Cancelar" }).click();

  forceKill(nucleo.pid);
  await page.getByTestId("core-lost").waitFor();
  await page.screenshot({ path: join(capturas, "nucleo-perdido.png") });

  const salida = {
    fecha: new Date().toISOString(),
    perfil: PERFIL,
    nota: "Compilado con la feature e2e. La apertura incluye el CDP conectado después de arrancar.",
    nucleo_reposo_sin_sesiones_mb: nucleoSinSesiones,
    apertura_ms: aperturas,
    apertura_mediana_ms: median(aperturas),
    ram_privada_mb_con_ventana_y_una_sesion: grupos,
  };
  mkdirSync(join(DOCS, "h1-datos"), { recursive: true });
  writeFileSync(join(DOCS, "h1-datos", "medicion.json"), `${JSON.stringify(salida, null, 2)}\n`);
  console.log(salida);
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
