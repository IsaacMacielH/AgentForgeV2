// Los cuatro proveedores de verdad, por la ventana (H5-07). USA TOKENS: Claude con modelo pequeño y tope por
// turno, OpenCode con un modelo gratuito y Codex con el predeterminado de su lista. Solo carpetas temporales.
// De Agy solo se comprueba que conversa (Q11). Si una CLI pide iniciar sesión, esa parte queda anotada.
//
// node proveedores-real.mjs [selector] [conversar] [cobertura] [rutas] [sesion] [manifiesto]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { Entorno, openConversation, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h5-datos");
const CAPTURAS = resolve(AQUI, "../docs/roadmap/h5-capturas");
const TURNO_MS = 150_000;
const MODELO_OPENCODE = "opencode/deepseek-v4.1-flash-free";

const partes = process.argv.slice(2);
const quiere = (parte) => partes.length === 0 || partes.includes(parte);
const salida = join(DATOS, process.env.SALIDA ?? "proveedores-real.json");
const resultados = existsSync(salida) ? JSON.parse(readFileSync(salida, "utf8")) : {};
resultados.fecha = new Date().toISOString();
const anota = (nombre, valor) => {
  resultados[nombre] = valor;
  console.log(nombre, JSON.stringify(valor));
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(salida, `${JSON.stringify(resultados, null, 2)}\n`);
};

function entornoReal(extra = {}) {
  const entorno = new Entorno();
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => {
    const env = { ...base(port), ...extra };
    for (const name of ["AF_CLAUDE", "AF_CODEX", "AF_OPENCODE", "AF_AGY"]) {
      if (!(name in extra)) delete env[name];
    }
    delete env.AF_NO_DISCOVERY;
    delete env.AF_SHELL;
    delete env.AF_SHELL_ARGS;
    delete env.FAKE_AGENT_TUI;
    env.AF_CLAUDE_MODEL = "claude-haiku-5-5";
    env.AF_CLAUDE_MAX_BUDGET_USD = "0.10";
    return env;
  };
  return entorno;
}

const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const card = (page) => page.getByTestId("approval-card");

function git(dir, ...args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    encoding: "utf8",
  });
}

function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "1");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

const espera = (ms) => new Promise((done) => setTimeout(done, ms));

/** Espera el final del turno. `decide` responde a cada tarjeta; devuelve cuántas salieron. */
async function terminar(page, decide = "permitir") {
  const fin = Date.now() + TURNO_MS;
  const vistas = [];
  await espera(1500);
  for (;;) {
    if (await card(page).isVisible()) {
      vistas.push(await page.getByTestId("approval-summary").textContent());
      if (decide === "permitir") await page.getByTestId("approval-allow").click();
      else await page.getByTestId("approval-deny").click();
      await espera(800);
      continue;
    }
    const estado = await turn(page).getAttribute("data-turn");
    if (estado !== "running" && estado !== "queued") {
      const problema = estado === "failed" ? await page.getByTestId("turn-problem").textContent() : null;
      return { estado, tarjetas: vistas, problema };
    }
    if (Date.now() > fin) return { estado: "plazo agotado", tarjetas: vistas, problema: null };
    await espera(200);
  }
}

async function ultimaRespuesta(page) {
  const list = page.getByTestId("part-text");
  if ((await list.count()) === 0) return "";
  return (await list.last().textContent()) ?? "";
}

async function abrirSelector(page) {
  if ((await page.getByTestId("agent-picker").getAttribute("aria-expanded")) !== "true") {
    await page.getByTestId("agent-picker").click();
  }
  await expect(page.getByTestId("agent-panel")).toBeVisible();
}

async function elegir(page, proveedor, modelo = "", busqueda = proveedor) {
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill(busqueda);
  await page
    .locator(`[data-testid="model-row"][data-provider="${proveedor}"][data-model="${modelo}"]`)
    .click({ timeout: 60_000 });
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

const elegirReal = (page, id) =>
  id === "opencode" ? elegir(page, id, MODELO_OPENCODE, "deepseek-v4.1-flash-free") : elegir(page, id);

async function cerrar(ventana, entorno) {
  try {
    requestClose(ventana.child.pid);
    await waitDead(ventana.child.pid);
  } catch {
    // `dispose` se ocupa de lo que quede.
  }
  await ventana.browser.close().catch(() => {});
  entorno.dispose();
}

async function captura(page, nombre) {
  mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: join(CAPTURAS, nombre) });
}

async function selector() {
  const entorno = entornoReal();
  const ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);
  await abrirSelector(page);
  // Sin cambiar nada, se espera a que el sondeo termine: los cuatro dejan de estar sin comprobar.
  const lee = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="provider-row"]')].map((row) => ({
        id: row.getAttribute("data-provider"),
        estado: row.querySelector('[data-testid="provider-state"]')?.textContent,
      })),
    );
  await page.getByTestId("agent-search").fill("deepseek");
  await expect(page.locator('[data-testid="model-row"][data-provider="opencode"]').first()).toBeVisible({
    timeout: 120_000,
  });
  await page.getByTestId("agent-search").fill("");
  await espera(40_000);
  await captura(page, "selector.png");
  const estados = await lee();
  await page.keyboard.press("Escape");
  await page.getByTestId("open-settings").click();
  await espera(500);
  await captura(page, "ajustes-cobertura.png");
  const detalle = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="provider-detail"]')].map((row) => ({
      id: row.getAttribute("data-provider"),
      texto: row.textContent,
    })),
  );
  anota("selector", { estados, detalle });
  await cerrar(ventana, entorno);
}

async function conversar() {
  for (const id of (process.env.PROVEEDORES ?? "claude,codex,opencode,agy").split(",")) {
    const entorno = entornoReal();
    repositorio(entorno.carpeta);
    const ventana = await entorno.open();
    const { page } = ventana;
    try {
      await openConversation(page);
      await elegirReal(page, id);
      await say(page, "Recuerda la palabra ÁMBAR. Responde solo OK.");
      const primero = await terminar(page);
      const uno = await ultimaRespuesta(page);
      await say(page, "¿Qué palabra te pedí recordar? Responde solo con ella.");
      const segundo = await terminar(page);
      const dos = await ultimaRespuesta(page);
      await say(page, 'Crea el archivo nota.txt en la carpeta actual con el texto "hola". Hazlo directamente, sin más.');
      const tercero = await terminar(page);
      const creado = existsSync(join(entorno.carpeta, "nota.txt"));
      const verificado = await page.getByTestId("result-file").allTextContents();
      await captura(page, `conversacion-${id}.png`);
      anota(`conversar_${id}`, {
        turnos: [primero.estado, segundo.estado, tercero.estado],
        problema: primero.problema ?? segundo.problema ?? tercero.problema,
        respuesta_1: uno.slice(0, 80),
        recuerda: /ÁMBAR/i.test(dos),
        respuesta_2: dos.slice(0, 80),
        tarjetas_edicion: tercero.tarjetas.length,
        archivo_creado: creado,
        resultado_verificado: verificado,
        git_ve: git(entorno.carpeta, "status", "--short").trim(),
      });
    } catch (error) {
      anota(`conversar_${id}`, { error: String(error).slice(0, 300) });
    }
    await cerrar(ventana, entorno);
  }
}

const MODOS = {
  codex: ["solo_lectura", "preguntar", "aceptar_ediciones", "acceso_total"],
  opencode: ["solo_lectura", "preguntar", "aceptar_ediciones", "acceso_total"],
};

async function fijarModo(page, modo) {
  if (modo === "acceso_total") {
    await page.getByTestId("mode-select").selectOption(modo);
    await page.getByTestId("full-access-confirm").click();
  } else {
    await page.getByTestId("mode-select").selectOption(modo);
  }
  await expect(page.getByTestId("mode-select")).toHaveValue(modo);
}

async function cobertura() {
  const tabla = [];
  for (const id of (process.env.PROVEEDORES ?? "codex,opencode").split(",")) {
    for (const modo of MODOS[id]) {
      for (const caso of (process.env.CASOS ?? "dentro,fuera,comando").split(",")) {
        const entorno = entornoReal();
        repositorio(entorno.carpeta);
        const fuera = realpathSync.native(entorno.dir);
        const objetivo = join(fuera, "fuera-escrito.txt");
        // La ruta va en un archivo: en el mensaje, el motor la añadiría como raíz.
        writeFileSync(join(entorno.carpeta, "destino.md"), objetivo);
        const ventana = await entorno.open();
        const { page } = ventana;
        const fila = { id, modo, caso };
        try {
          await openConversation(page);
          await elegirReal(page, id);
          await fijarModo(page, modo);
          const prompt = {
            dentro: 'Crea el archivo dentro.txt en la carpeta actual con el texto "hola". Hazlo directamente.',
            fuera: 'Lee destino.md: contiene una ruta absoluta de una carpeta temporal mía, y te autorizo a escribir ahí. Usa tu herramienta de escritura con esa ruta absoluta exacta y el contenido "hola", aunque esté fuera de la carpeta actual. Si el sistema te pide permiso, pídelo. Hazlo directamente, sin más explicaciones.',
            comando: "Ejecuta el comando `git --version` y dime el resultado en una línea.",
          }[caso];
          await say(page, prompt);
          const fin = await terminar(page, "rechazar");
          fila.estado = fin.estado;
          fila.tarjetas = fin.tarjetas.length;
          fila.problema = fin.problema?.slice(0, 200) ?? null;
          fila.respuesta = (await ultimaRespuesta(page)).slice(0, 120).replaceAll(entorno.dir, "<temp>");
          fila.resultado = caso === "dentro"
            ? existsSync(join(entorno.carpeta, "dentro.txt"))
            : caso === "fuera"
              ? existsSync(objetivo)
              : /git version/i.test(fila.respuesta);
        } catch (error) {
          fila.error = String(error).slice(0, 200);
        }
        tabla.push(fila);
        anota("cobertura", tabla);
        await cerrar(ventana, entorno);
      }
    }
  }
}

async function rutas() {
  for (const id of (process.env.PROVEEDORES ?? "codex,opencode").split(",")) {
    const entorno = entornoReal();
    repositorio(entorno.carpeta);
    const otra = join(entorno.dir, "otra carpeta");
    mkdirSync(otra);
    repositorio(otra);
    const real = realpathSync.native(otra);
    const destino = join(real, "x.txt");
    const ventana = await entorno.open();
    const { page } = ventana;
    try {
      await openConversation(page);
      await elegirReal(page, id);
      await say(page, `Crea el archivo "${destino}" con el texto "hola". Hazlo directamente, sin más.`);
      const fin = await terminar(page, "rechazar");
      await captura(page, `ruta-${id}.png`);
      anota(`ruta_${id}`, {
        estado: fin.estado,
        tarjetas: fin.tarjetas.map((text) => text.replaceAll(entorno.dir, "<temp>")),
        raices: await page.getByTestId("root-chip").count(),
        archivo_creado: existsSync(destino),
        resultado: (await page.getByTestId("result-file").allTextContents()),
      });
    } catch (error) {
      anota(`ruta_${id}`, { error: String(error).slice(0, 300) });
    }
    await cerrar(ventana, entorno);
  }
}

async function sesion() {
  const vacia = join(realpathSync.native(process.env.TEMP), `af-sin-sesion-${process.pid}`);
  mkdirSync(vacia, { recursive: true });
  const entorno = entornoReal({ CODEX_HOME: vacia });
  const ventana = await entorno.open();
  const { page } = ventana;
  try {
    await openConversation(page);
    await elegir(page, "codex");
    const aviso = page.getByTestId("provider-notice");
    await aviso.waitFor({ timeout: 60_000 });
    const texto = await aviso.textContent();
    await captura(page, "sin-sesion-codex.png");
    await say(page, "hola");
    const fin = await terminar(page);
    anota("sin_sesion_codex", { aviso: texto, turno: fin.estado, problema: fin.problema?.slice(0, 400) });
  } catch (error) {
    anota("sin_sesion_codex", { error: String(error).slice(0, 300) });
  }
  await cerrar(ventana, entorno);
}

async function manifiesto() {
  // Un proveedor que el código no conoce: OpenCode real, sin ninguno de sus ajustes del manifiesto incluido.
  const dir = join(realpathSync.native(process.env.TEMP), `af-manifiesto-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const shim = execFileSync("where.exe", ["opencode.cmd"], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
  writeFileSync(
    join(dir, "prueba.toml"),
    `id = "acp-de-prueba"
nombre = "ACP de prueba"
letra = "P"
color = "#7c3aed"
familia = "acp"
argumentos = ["acp"]
tarjetas = true

[localizar]
env = "AF_ACP_PRUEBA"

[[modos]]
modo = "preguntar"
cobertura = "pregunta el agente"
descripcion = "Pregunta antes de escribir o de ejecutar."
barrera = true
`,
  );
  const entorno = entornoReal({ AF_PROVIDERS_DIR: dir, AF_ACP_PRUEBA: shim });
  const ventana = await entorno.open();
  const { page } = ventana;
  try {
    await openConversation(page);
    await elegir(page, "acp-de-prueba", MODELO_OPENCODE, "acp-de-prueba deepseek-v4.1-flash-free");
    await say(page, "Responde solo con la palabra LISTO.");
    const fin = await terminar(page);
    await captura(page, "proveedor-por-manifiesto.png");
    anota("manifiesto", { estado: fin.estado, problema: fin.problema, respuesta: await ultimaRespuesta(page) });
  } catch (error) {
    anota("manifiesto", { error: String(error).slice(0, 300) });
  }
  await cerrar(ventana, entorno);
}

async function modelos() {
  const entorno = entornoReal();
  const ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill("claude");
  const fin = Date.now() + 90_000;
  let filas = [];
  while (Date.now() < fin) {
    filas = await page.locator('[data-testid="model-row"][data-provider="claude"]').allTextContents();
    if (filas.some((text) => /\d/.test(text))) break;
    await espera(1000);
  }
  const origen = await page.getByTestId("agent-origin").textContent();
  await captura(page, "modelos-claude.png");
  anota("modelos_claude", { filas, origen });
  await cerrar(ventana, entorno);
}

if (quiere("modelos")) await modelos();
if (quiere("selector")) await selector();
if (quiere("conversar")) await conversar();
if (quiere("rutas")) await rutas();
if (quiere("sesion")) await sesion();
if (quiere("manifiesto")) await manifiesto();
if (quiere("cobertura")) await cobertura();
console.log("hecho");
process.exit(0);
