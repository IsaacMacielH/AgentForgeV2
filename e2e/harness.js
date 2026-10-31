// Lanza la app real con carpeta de datos y pipe propios, y la controla por CDP.
// Antes hace falta `powershell -File e2e\compilar.ps1`.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

const RAIZ_DEFECTO = "D:\\Documentos\\Proyectos\\AgentForgeV2\\target";

export const target = (perfil = "debug") =>
  resolve(process.env.CARGO_TARGET_DIR ?? RAIZ_DEFECTO, perfil);

const powershell = (script) =>
  execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
  }).trim();

export const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Procesos de este entorno: los binarios del perfil y las WebView de su carpeta de datos. */
export function ours(dir, perfil = "debug") {
  const bin = target(perfil).replaceAll("'", "''");
  const data = dir.replaceAll("'", "''");
  const lines = powershell(
    `Get-CimInstance Win32_Process -Filter "Name='af-core-host.exe' or Name='af-app.exe' or Name='af-app-plain.exe' or Name='fake-agent.exe' or Name='msedgewebview2.exe'" |
     Where-Object { ($_.ExecutablePath -and $_.ExecutablePath.StartsWith('${bin}', 'OrdinalIgnoreCase')) -or ($_.CommandLine -and $_.CommandLine.Contains('${data}')) } |
     ForEach-Object { $_.Name + ' ' + $_.ProcessId }`,
  );
  return lines ? lines.split(/\r?\n/) : [];
}

export async function expectNoProcesses(dir) {
  await expect.poll(() => ours(dir), { timeout: 20_000, intervals: [250] }).toEqual([]);
}

async function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

let counter = 0;

/** Un entorno aislado: carpeta y pipe. Puede abrir la ventana varias veces. */
export class Entorno {
  constructor(perfil = "debug") {
    this.perfil = perfil;
    this.dir = mkdtempSync(join(tmpdir(), "af-e2e-"));
    this.pipe = `\\\\.\\pipe\\af-e2e-${process.pid}-${++counter}`;
  }

  env(port) {
    return {
      ...process.env,
      AF_DATA_DIR: this.dir,
      AF_PIPE: this.pipe,
      AF_CDP_PORT: String(port),
      AF_CORE_HOST: join(target(this.perfil), "af-core-host.exe"),
      AF_FAKE_AGENT: join(target(this.perfil), "fake-agent.exe"),
      FAKE_AGENT_TICK_MS: "100",
    };
  }

  /** Abre la ventana y espera a que conecte con el núcleo. */
  async open(exe = "af-app.exe") {
    const port = await freePort();
    const child = spawn(join(target(this.perfil), exe), [], {
      env: this.env(port),
      stdio: "ignore",
      detached: true,
    });
    child.unref();
    const browser = await connect(port);
    const page = browser.contexts()[0].pages()[0];
    const ventana = { child, browser, page, port };
    await expect(page.getByTestId("connection")).toHaveAttribute("data-core-pid", /\d+/, {
      timeout: 20_000,
    });
    return ventana;
  }

  /** Apaga lo que quede y borra la carpeta. */
  dispose() {
    for (const entry of ours(this.dir, this.perfil)) {
      try {
        process.kill(Number(entry.split(" ")[1]));
      } catch {
        // Ya no existe.
      }
    }
    try {
      rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Una WebView aún la retiene: es la carpeta temporal.
    }
  }
}

async function connect(port) {
  const end = Date.now() + 30_000;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      if (browser.contexts()[0]?.pages()[0]) return browser;
      await browser.close();
    } catch (error) {
      if (Date.now() > end) throw error;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** Pulsa el botón de cerrar de verdad: WM_CLOSE a la ventana. */
export function requestClose(pid) {
  powershell(`[void](Get-Process -Id ${pid}).CloseMainWindow()`);
}

export function forceKill(pid) {
  powershell(`taskkill /F /PID ${pid} | Out-Null`);
}

export async function waitDead(pid) {
  await expect.poll(() => isAlive(pid), { timeout: 20_000, intervals: [100] }).toBe(false);
}

export const corePid = async (page) =>
  Number(await page.getByTestId("connection").getAttribute("data-core-pid"));

export async function startTicker(page) {
  await page.getByTestId("start").click();
  await expect(page.getByTestId("session-detail")).toContainText("proceso");
  await expect(page.getByTestId("output")).toContainText("tick 2", { timeout: 15_000 });
  return sessionPid(page);
}

export async function sessionPid(page) {
  const text = await page.getByTestId("session-detail").textContent();
  return Number(/proceso (\d+)/.exec(text)[1]);
}

/** El mayor contador que se ve en la salida. */
export async function lastTick(page) {
  const text = await page.getByTestId("output").textContent();
  return Math.max(0, ...[...text.matchAll(/tick (\d+)/g)].map((m) => Number(m[1])));
}
