// La TUI de las cuatro CLIs y una terminal de verdad, por la ventana (H6-05). USA TOKENS: un turno por CLI,
// para tener una sesión que reanudar. En la TUI no se escribe nada y no se contesta a ningún diálogo.
// Solo carpetas temporales. De Agy solo se comprueba que abre (Q11).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { Entorno, openConversation, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h6-datos");
const CAPTURAS = resolve(AQUI, "../docs/roadmap/h6-capturas");
const MODELO_OPENCODE = "opencode/deepseek-v4.1-flash-free";
mkdirSync(DATOS, { recursive: true });
mkdirSync(CAPTURAS, { recursive: true });

const salida = join(DATOS, "lienzo-real.json");
const resultados = existsSync(salida) ? JSON.parse(readFileSync(salida, "utf8")) : {};
resultados.fecha = new Date().toISOString();
const anota = (nombre, valor) => {
  resultados[nombre] = valor;
  console.log(nombre, JSON.stringify(valor).slice(0, 1500));
  writeFileSync(salida, `${JSON.stringify(resultados, null, 2)}\n`);
};

function entornoReal() {
  const entorno = new Entorno();
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => {
    const env = { ...base(port) };
    for (const name of ["AF_CLAUDE", "AF_CODEX", "AF_OPENCODE", "AF_AGY", "AF_SHELL", "AF_SHELL_ARGS", "FAKE_AGENT_TUI"]) {
      delete env[name];
    }
    delete env.AF_NO_DISCOVERY;
    env.AF_CLAUDE_MODEL = "claude-haiku-5-5";
    env.AF_CLAUDE_MAX_BUDGET_USD = "0.10";
    return env;
  };
  return entorno;
}

const espera = (ms) => new Promise((done) => setTimeout(done, ms));
const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const pantalla = (page, id) => page.evaluate((terminal) => window.__afTerminalText(terminal), id);

async function terminar(page) {
  const fin = Date.now() + 150_000;
  await espera(1500);
  for (;;) {
    const estado = await turn(page).getAttribute("data-turn");
    if (estado !== "running" && estado !== "queued") return estado;
    if (Date.now() > fin) return "plazo agotado";
    await espera(200);
  }
}

async function elegir(page, proveedor, modelo = "", busqueda = proveedor) {
  await page.getByTestId("agent-picker").click();
  await page.getByTestId("agent-search").fill(busqueda);
  await page
    .locator(`[data-testid="model-row"][data-provider="${proveedor}"][data-model="${modelo}"]`)
    .click({ timeout: 60_000 });
}

async function cerrar(ventana, entorno) {
  await ventana.page.getByTestId("stop-all").click({ timeout: 2000 }).catch(() => {});
  try {
    requestClose(ventana.child.pid);
    await ventana.page.getByTestId("close-stop").click({ timeout: 3000 }).catch(() => {});
    await waitDead(ventana.child.pid);
  } catch {
    // `dispose` se ocupa de lo que quede.
  }
  await ventana.browser.close().catch(() => {});
  entorno.dispose();
}

const limpio = (text, entorno) =>
  text
    .replaceAll(entorno.dir, "<temp>")
    .replaceAll(entorno.dir.replaceAll("\\", "/"), "<temp>")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(0, 30)
    .join("\n");

for (const id of (process.env.PROVEEDORES ?? "claude,codex,opencode,agy").split(",")) {
  const entorno = entornoReal();
  const ventana = await entorno.open();
  const { page } = ventana;
  try {
    await openConversation(page);
    if (id === "opencode") await elegir(page, id, MODELO_OPENCODE, "deepseek-v4.1-flash-free");
    else if (id !== "claude") await elegir(page, id);
    await say(page, "Responde solo con la palabra ÁMBAR.");
    const estado = await terminar(page);
    await page.getByTestId("open-tui").click();
    const elemento = page.getByTestId("terminal").last();
    await expect(elemento).toBeVisible({ timeout: 60_000 });
    const terminal = await elemento.getAttribute("data-terminal");
    await espera(20_000);
    const texto = await pantalla(page, terminal);
    await page.screenshot({ path: join(CAPTURAS, `tui-${id}.png`) });
    anota(`tui_${id}`, {
      turno: estado,
      sigue_abierta: (await page.getByTestId("terminal-exited").count()) === 0,
      aviso: await page.getByTestId("terminal-notice").count(),
      ve_la_palabra: /ÁMBAR/.test(texto),
      pantalla: limpio(texto, entorno),
    });
    await page.getByTestId("tui-close").click({ timeout: 5000 }).catch(() => {});
    await expect(page.getByTestId("tui-open")).toBeHidden({ timeout: 10_000 });
    anota(`tui_${id}_al_salir`, {
      aviso_en_transcript: (await page.getByText("Se cerró la terminal").count()) > 0,
    });
  } catch (error) {
    await page.screenshot({ path: join(CAPTURAS, `tui-${id}-fallo.png`) }).catch(() => {});
    anota(`tui_${id}`, { error: String(error).slice(0, 400) });
  }
  await cerrar(ventana, entorno);
}

// Una terminal de verdad: PowerShell, un paginador a pantalla completa y cambios de tamaño.
if (!process.env.PROVEEDORES) {
  const entorno = entornoReal();
  execFileSync("git", ["init", "-q"], { cwd: entorno.carpeta });
  for (let index = 0; index < 120; index++) {
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", `Cambio número ${index}`],
      { cwd: entorno.carpeta },
    );
  }
  const ventana = await entorno.open();
  const { page } = ventana;
  try {
    await openConversation(page);
    await page.getByTestId("open-terminal").click();
    const elemento = page.getByTestId("terminal").last();
    await expect(elemento).toBeVisible({ timeout: 30_000 });
    const terminal = await elemento.getAttribute("data-terminal");
    await espera(4000);
    await page.locator(".xterm").first().click();
    await page.keyboard.type("git log --oneline");
    await page.keyboard.press("Enter");
    await espera(2500);
    const paginador = await pantalla(page, terminal);
    await page.screenshot({ path: join(CAPTURAS, "paginador.png") });

    const separador = page.getByTestId("panel-resize");
    const caja = await separador.boundingBox();
    await page.mouse.move(caja.x + 1, caja.y + 100);
    await page.mouse.down();
    await page.mouse.move(caja.x - 300, caja.y + 100, { steps: 10 });
    await page.mouse.up();
    await espera(1500);
    const ancha = await pantalla(page, terminal);
    await page.screenshot({ path: join(CAPTURAS, "paginador-mas-ancho.png") });

    await page.locator(".xterm").first().click();
    await page.keyboard.press("q");
    await espera(800);
    await page.keyboard.type("echo marca-$((6*7))");
    await page.keyboard.press("Enter");
    await espera(1500);
    const despues = await pantalla(page, terminal);
    anota("terminal", {
      paginador_muestra_commits: /Cambio número 119/.test(paginador),
      sigue_tras_redimensionar: /Cambio número/.test(ancha),
      columnas_antes: paginador.split("\n").reduce((max, line) => Math.max(max, line.length), 0),
      vuelve_al_interprete: /marca-42/.test(despues),
    });
  } catch (error) {
    anota("terminal", { error: String(error).slice(0, 400) });
  }
  await cerrar(ventana, entorno);
}
console.log("hecho");
process.exit(0);
