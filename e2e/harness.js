// Lanza la app real con carpeta de datos y pipe propios, y la controla por CDP.
// Solo una ejecución a la vez: al terminar mata los binarios de la carpeta de compilación.
// Antes hace falta `powershell -File e2e\compilar.ps1`.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
    `Get-CimInstance Win32_Process -Filter "Name='af-core-host.exe' or Name='af-app.exe' or Name='af-app-plain.exe' or Name='fake-agent.exe' or Name='af-agent.exe' or Name='af-mcp.exe' or Name='msedgewebview2.exe'" |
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
    this.carpeta = join(this.dir, "proyecto");
    mkdirSync(this.carpeta);
  }

  env(port) {
    return {
      ...process.env,
      AF_DATA_DIR: this.dir,
      AF_PIPE: this.pipe,
      AF_CDP_PORT: String(port),
      AF_CORE_HOST: join(target(this.perfil), "af-core-host.exe"),
      AF_FAKE_AGENT: join(target(this.perfil), "fake-agent.exe"),
      AF_CLAUDE: join(target(this.perfil), "fake-agent.exe"),
      AF_CODEX: join(target(this.perfil), "fake-agent.exe"),
      AF_OPENCODE: join(target(this.perfil), "fake-agent.exe"),
      AF_AGY: join(target(this.perfil), "fake-agent.exe"),
      AF_OPENFERENCE: join(target(this.perfil), "fake-agent.exe"),
      AF_NO_DISCOVERY: "1",
      AF_SHELL: join(target(this.perfil), "fake-agent.exe"),
      AF_SHELL_ARGS: "pty echo",
      FAKE_AGENT_TUI: "1",
      // Ningún entorno de prueba muestra avisos en el escritorio ni registra nada en Windows.
      AF_NOTIFY_LOG: join(this.dir, "avisos.log"),
      AF_MCP: join(target(this.perfil), "af-mcp.exe"),
      AF_GH: join(target(this.perfil), "fake-gh.exe"),
      AF_E2E_FOLDER: this.carpeta,
      FAKE_AGENT_DELTA_MS: "5",
    };
  }

  /** Abre la ventana y, salvo `conectada: false`, espera a que conecte con el núcleo. */
  async open(exe = "af-app.exe", { conectada = true } = {}) {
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
    if (!conectada) return ventana;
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

/**
 * Empieza una conversación nueva en la carpeta de la prueba. Sin proyectos, «Nueva conversación» la abre
 * directamente; con alguno, ofrece elegir, y aquí se pide una carpeta.
 */
export async function newConversation(page) {
  await page.getByTestId("new-conversation").click();
  if (await page.getByTestId("project-choice").first().isVisible()) {
    await page.getByTestId("open-folder").click();
  }
}

export async function openConversation(page) {
  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
}

export async function say(page, text) {
  const input = page.getByTestId("composer-input");
  await input.fill(text);
  await input.press("Enter");
}

export const agentPids = (entorno) =>
  ours(entorno.dir, entorno.perfil)
    .filter((entry) => entry.startsWith("fake-agent.exe"))
    .map((entry) => Number(entry.split(" ")[1]));

/** Un turno que dura un minuto. Devuelve el pid del proceso. */
export async function startSlowTurn(page, entorno) {
  await say(page, "slow");
  await expect(page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });
  const [pid] = agentPids(entorno);
  expect(pid).toBeGreaterThan(0);
  return pid;
}

/** Elige el modo de permisos en su menú del compositor. */
export async function chooseMode(page, mode) {
  await page.getByTestId("mode-select").click();
  await page.getByTestId(`mode-select-${mode}`).click();
}

/** Los nombres de los modos que ofrece el menú de permisos. Lo abre y lo cierra. */
export async function modeOptions(page) {
  await page.getByTestId("mode-select").click();
  const menu = page.getByRole("menu", { name: "Modo de permisos" });
  await menu.waitFor();
  const labels = await menu.locator('[role="menuitemradio"]').evaluateAll((rows) => rows.map((row) => row.dataset.label));
  await page.keyboard.press("Escape");
  return labels;
}

/** Abre Ajustes en una de sus secciones (permisos, avisos, apariencia, roles, proveedores, version). */
export async function openSettings(page, section = "permisos") {
  await page.getByTestId("open-settings").click();
  await page.getByTestId(`settings-nav-${section}`).click();
  await page.getByTestId(`settings-${section}`).waitFor();
}

/** Elige una opción de un `Select` (un desplegable en píldora que abre un menú). */
export async function choose(page, testId, value) {
  await page.getByTestId(testId).click();
  await page.getByTestId(`${testId}-${value}`).click();
}

/** Abre, si no lo está, el panel de carpetas del selector de entorno. */
export async function openRoots(page) {
  if (!(await page.getByTestId("roots").isVisible())) await page.getByTestId("environment-picker").click();
  await page.getByTestId("roots").waitFor();
}

/** Cierra el panel de carpetas, si está abierto, con su propio disparador. */
export async function closeRoots(page) {
  if (await page.getByTestId("roots").isVisible()) await page.getByTestId("environment-picker").click();
  await page.getByTestId("roots").waitFor({ state: "detached" });
}

/**
 * Pulsa algo que cierra la ventana (Seguir en segundo plano). La ventana puede irse antes de que Playwright
 * confirme el clic: ese error es el resultado esperado. Quien llama comprueba después que se cerró.
 */
export async function clickClosing(locator) {
  try {
    await locator.click();
  } catch (error) {
    if (!/has been closed/.test(String(error))) throw error;
  }
}
