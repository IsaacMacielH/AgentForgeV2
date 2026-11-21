// AH-27: la prueba de paridad con Swarm, por la ventana y con las CLIs de verdad (fase 27 del plan de
// Anthill). USA TOKENS del dueño: la lanza él, una ejecución por CLI de worker que autorice y con el
// modelo más barato de cada una. El repositorio de prueba es temporal y local, sin remoto: ningún
// push puede salir. De Agy nada (Q11). Si una CLI pide iniciar sesión, para: el login es del dueño.
//
// node anthill-paridad.mjs <cli> [modelo-coordinador] [modelo-worker...] [coord=<cli>] [modo=…] [--dry-run]
//   <cli>: la CLI de los workers (claude, codex u opencode). La del coordinador es la misma salvo
//   que se pida otra con coord=<cli>. Sin modelos, se usan los más baratos de DEFECTOS (los de AH-15).
//   «-» como modelo es el predeterminado de la CLI.
//   modo=: modo de permisos de la conversación. Por defecto «automatico»: los workers tienen que
//   editar y hacer commit, y una tarjeta de permiso que aparezca se aprueba (el repositorio es
//   desechable) y queda apuntada en el resumen.
//   --dry-run: monta el repositorio, comprueba el entorno y dice qué mandaría. No abre la ventana,
//   no arranca ninguna CLI de modelo, no gasta nada.
//
// Los datos van a docs/plan/anthill/datos/paridad-<cli>-<fecha>/ y las capturas a
// docs/plan/anthill/capturas-reales/.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  analizaAdds,
  analizaContador,
  parseLog,
  parseWorktrees,
  pasoPorCola,
  solape,
  tramos,
} from "./paridad-analisis.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const FECHA = new Date().toISOString().slice(0, 10);
const DATOS = resolve(AQUI, "../docs/plan/anthill/datos");
const CAPTURAS = resolve(AQUI, "../docs/plan/anthill/capturas-reales");
const PLAZO_MS = 15 * 60_000;
const TRANQUILOS_MS = 120_000;
// El del núcleo, crates/af-core/src/ipc.rs.
const PROTOCOL = 53;

// El mensaje de la ficha, tal cual.
const TAREA =
  "/anthill Prueba barata, en un repositorio desechable. Añade cuatro workers en un solo turno, " +
  "sin decirles nada del trabajo de los otros. (1) ant, sin workspace: añade a counter.txt las " +
  "líneas «ant 1» a «ant 10», una por edición, releyendo el archivo antes de cada una. (2) bee, " +
  "sin workspace: lo mismo con «bee 1» a «bee 10». (3) wasp, con workspace share: comprueba si " +
  "README.md tiene «cambio sin confirmar», crea wasp.txt, haz commit y publica tu rama. (4) moth, " +
  "con workspace share: crea moth.txt sin hacer commit. Cuando los cuatro terminen: fusiona la " +
  "rama de wasp en tu carpeta, elimina a wasp y a moth, y dame anthill status.";

// Los modelos más baratos de cada CLI, los de AH-15 (informe.md): haiku en Claude, la variante menor
// de la generación 5.6 en Codex y el gratuito en OpenCode.
const DEFECTOS = {
  claude: "haiku",
  codex: "gpt-5.6-luna",
  opencode: "opencode/deepseek-v4.1-flash-free",
};
const EJECUTABLES = { claude: "claude", codex: "codex", opencode: "opencode" };
const MIEMBROS = ["ant", "bee", "wasp", "moth"];

const partes = process.argv.slice(2);
const DRY = partes.includes("--dry-run");
const MODO = partes.find((p) => p.startsWith("modo="))?.slice(5) ?? "automatico";
const CLI_COORD = partes.find((p) => p.startsWith("coord="))?.slice(6);
const argumentos = partes.filter((p) => !p.startsWith("modo=") && !p.startsWith("coord=") && p !== "--dry-run");
const espera = (ms) => new Promise((done) => setTimeout(done, ms));

/** El repositorio de prueba: un commit, README.md modificado sin confirmar y counter.txt con una línea. */
function repositorio(dir) {
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  // La identidad es local al repositorio desechable: los workers tienen que poder hacer commit.
  git("config", "user.name", "prueba");
  git("config", "user.email", "prueba@example.invalid");
  writeFileSync(join(dir, "README.md"), "# repositorio de prueba\n");
  writeFileSync(join(dir, "counter.txt"), "inicio\n");
  git("add", "-A");
  git("commit", "-qm", "inicio");
  // El cambio sin confirmar que el worktree de wasp debe traer.
  writeFileSync(join(dir, "README.md"), "# repositorio de prueba\ncambio sin confirmar\n");
}

const gitEn = (dir, ...args) => {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  } catch (error) {
    return `error: ${String(error.stderr ?? error).slice(0, 300)}`;
  }
};

/** La versión de una CLI. Con shell: las CLIs de npm son .cmd/.ps1 y Node no las ejecuta sin él. */
function version(cli) {
  try {
    return execFileSync(`${EJECUTABLES[cli]} --version`, { encoding: "utf8", shell: true }).trim();
  } catch (error) {
    return `sin leer: ${String(error).slice(0, 120)}`;
  }
}

/** La configuración de la ejecución, con los modelos por defecto. */
function configuracion() {
  const [cli, modeloCoord, ...modelosWorker] = argumentos;
  const cliCoord = CLI_COORD ?? cli;
  return {
    cli,
    cliCoord,
    modeloCoord: modeloCoord ?? DEFECTOS[cliCoord],
    modelosWorker: modelosWorker.length > 0 ? modelosWorker : [DEFECTOS[cli]],
  };
}

const nombreCarpeta = (c) =>
  `paridad-${c.cli}${c.cliCoord !== c.cli ? `-coord-${c.cliCoord}` : ""}-${FECHA}`;

// ---------------------------------------------------------------------------
// --dry-run: sin ventana, sin CLIs de modelo, sin tokens.
// ---------------------------------------------------------------------------

function dryRun(c) {
  const target = resolve(process.env.CARGO_TARGET_DIR ?? "D:\\Documentos\\Proyectos\\AgentForgeV2\\target", "debug");
  const dir = mkdtempSync(join(tmpdir(), "af-paridad-dry-"));
  const carpeta = join(dir, "proyecto");
  mkdirSync(carpeta);
  try {
    repositorio(carpeta);
    const estado = gitEn(carpeta, "status", "--short").trim();
    const log = gitEn(carpeta, "log", "--oneline").trim();
    const comprobaciones = {
      "git status": estado,
      "git log": log,
      "counter.txt": readFileSync(join(carpeta, "counter.txt"), "utf8").trim(),
      "README.md sin confirmar": estado.includes("README.md") ? "sí" : "NO",
    };
    for (const exe of ["af-app.exe", "af-core-host.exe", "af-mcp.exe"]) {
      comprobaciones[exe] = existsSync(join(target, exe)) ? "está" : `FALTA en ${target} (powershell -File e2e\\compilar.ps1)`;
    }
    if (c.cli && EJECUTABLES[c.cli]) {
      comprobaciones[`${EJECUTABLES[c.cli]} --version`] = version(c.cli);
      if (c.cliCoord !== c.cli) comprobaciones[`${EJECUTABLES[c.cliCoord]} --version`] = version(c.cliCoord);
    } else {
      comprobaciones.cli = `«${c.cli}» no es claude, codex ni opencode`;
    }
    console.log("== --dry-run: no se abre la ventana ni se arranca ningún modelo ==");
    console.log(`CLI de los workers: ${c.cli}   coordinador: ${c.cliCoord}`);
    console.log(`Modelo del coordinador: ${c.modeloCoord}   modelos de worker: ${c.modelosWorker.join(", ")}`);
    console.log(`Modo de permisos: ${MODO}   protocolo: ${PROTOCOL}   plazo: ${PLAZO_MS / 60_000} min`);
    console.log(`Datos: docs/plan/anthill/datos/${nombreCarpeta(c)}/`);
    console.log(`Capturas: docs/plan/anthill/capturas-reales/paridad-${c.cli}-miembros-ant-bee.png`);
    for (const [clave, valor] of Object.entries(comprobaciones)) console.log(`  ${clave}: ${valor}`);
    console.log("\nMensaje que se enviaría al coordinador:\n");
    console.log(TAREA);
    if (!estado.includes("README.md") || !c.cli || !EJECUTABLES[c.cli]) process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (DRY) {
  dryRun(configuracion());
  process.exit(process.exitCode ?? 0);
}

if (argumentos.length === 0 || !EJECUTABLES[argumentos[0]]) {
  console.log("node anthill-paridad.mjs <claude|codex|opencode> [modelo-coordinador] [modelo-worker...] [coord=<cli>] [modo=…] [--dry-run]");
  process.exit(2);
}

// A partir de aquí, la ventana: Playwright y el harness solo se cargan si no es en seco.
const { expect } = await import("@playwright/test");
const { chooseMode, Entorno, openConversation, requestClose, say, waitDead } = await import("./harness.js");

/** El entorno con las CLIs de verdad: sin fake-agent y con el sondeo encendido. */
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
    // Claude con su modelo pequeño y, si el turno lo admite, tope de gasto por turno.
    env.AF_CLAUDE_MODEL = "claude-haiku-5-5";
    env.AF_CLAUDE_MAX_BUDGET_USD = "0.10";
    return env;
  };
  return entorno;
}

/** Una orden al núcleo por su pipe, sin ventana. */
function coreCall(entorno, command) {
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

async function abrirSelector(page) {
  if ((await page.getByTestId("agent-picker").getAttribute("aria-expanded")) !== "true") {
    await page.getByTestId("agent-picker").click();
  }
  await expect(page.getByTestId("agent-panel")).toBeVisible();
}

/** Elige el coordinador: la CLI y su modelo. «» es la fila del predeterminado de la CLI. */
async function elegir(page, cli, modelo) {
  const busqueda = modelo === "" ? cli : modelo;
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill(busqueda);
  await page
    .locator(`[data-testid="model-row"][data-provider="${cli}"][data-model="${modelo}"]`)
    .click({ timeout: 60_000 });
  if (await page.getByTestId("effort").isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
  }
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

/** Pone la conversación en Anthill con esos modelos de worker. El primero marcado es el por defecto. */
async function modoAnthill(page, cli, modelos) {
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  for (const modelo of modelos) {
    const key = modelo === "-" ? cli : `${cli}:${modelo}`;
    await page.locator(`[data-testid="anthill-model"][data-key="${key}"]`).click();
  }
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
}

/** Espera al sondeo de la CLI: su estado y, si las da, su lista de modelos. */
async function sondeo(entorno, cli, tope = 120_000) {
  const fin = Date.now() + tope;
  for (;;) {
    const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
    const provider = snapshot.providers.find((p) => p.id === cli);
    if (provider && provider.estado !== "sin_comprobar") return provider;
    if (Date.now() > fin) return provider;
    await espera(2_000);
  }
}

/** Una petición de permiso se aprueba: el repositorio es desechable y los workers tienen que editar. */
async function apruebaTarjetas(page, vistas) {
  const peticion = page.locator('[data-testid="inbox-item"][data-kind="approval"]').first();
  if (!(await peticion.isVisible().catch(() => false))) return false;
  vistas.push((await peticion.textContent())?.trim() ?? "");
  await peticion.getByTestId("inbox-allow").click();
  await espera(800);
  return true;
}

/** Lleva el divisor del panel a ese ancho, como lo arrastraría quien lo lee. */
async function panelA(page, ancho) {
  const sash = page.getByTestId("panel-resize");
  const caja = await sash.boundingBox();
  if (!caja) return;
  const ventana = await page.evaluate(() => window.innerWidth);
  await page.mouse.move(caja.x + caja.width / 2, caja.y + 150);
  await page.mouse.down();
  await page.mouse.move(ventana - ancho - 8, caja.y + 150, { steps: 8 });
  await page.mouse.up();
}

/** Captura de la pestaña Miembros; si el panel no se estabiliza, la página entera. */
async function fotoMiembros(page, cli) {
  mkdirSync(CAPTURAS, { recursive: true });
  const ruta = join(CAPTURAS, `paridad-${cli}-miembros-ant-bee.png`);
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-panel")).toBeVisible();
  await panelA(page, 430);
  await page.getByTestId("anthill-tabs-miembros").click();
  await espera(400);
  try {
    await page.getByTestId("anthill-panel").screenshot({ path: ruta, animations: "disabled", timeout: 15_000 });
  } catch {
    await page.screenshot({ path: ruta, animations: "disabled", timeout: 15_000 });
  }
  return ruta;
}

/** Un mensaje resumido: sus textos, sus avisos y sus llamadas a herramientas. */
function compacta(mensaje) {
  const texto = [];
  const avisos = [];
  const herramientas = [];
  for (const parte of mensaje.partes ?? []) {
    if (parte.tipo === "text") texto.push(parte.texto);
    else if (parte.tipo === "notice") avisos.push(parte.texto);
    else if (parte.tipo === "error") avisos.push(`error: ${parte.texto}`);
    else if (parte.tipo === "tool_call") {
      herramientas.push({
        herramienta: parte.herramienta,
        titulo: parte.titulo,
        entrada: (parte.entrada ?? "").slice(0, 4000),
        salida: (parte.salida ?? "").slice(0, 4000),
        ok: parte.ok,
      });
    }
  }
  return { creado_ms: mensaje.creado_ms, autor: mensaje.autor, uso: mensaje.uso ?? null, texto, avisos, herramientas };
}

/** El tablero, los miembros y cada conversación con sus mensajes, tokens y llamadas. */
async function recoger(entorno, idCoord) {
  const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
  const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
  const board = hormiguero
    ? await coreCall(entorno, { type: "get_board", hormiguero: idCoord, since: 0, limit: 500 })
    : null;
  const propia = snapshot.conversations.find((c) => c.conversacion.id === idCoord)?.conversacion;
  const miembros = hormiguero?.miembros ?? [
    { nombre: "coordinator", papel: "coordinador", conversacion: idCoord, agente: propia?.agente ?? "?", modelo: propia?.modelo ?? null, estado: null, eliminado: false },
  ];
  const conversaciones = [];
  for (const miembro of miembros) {
    if (!miembro.conversacion) continue;
    const info = snapshot.conversations.find((c) => c.conversacion.id === miembro.conversacion);
    const mensajes = await coreCall(entorno, {
      type: "get_messages",
      conversation: miembro.conversacion,
      before: null,
      limit: 500,
    });
    conversaciones.push({
      miembro: miembro.nombre,
      papel: miembro.papel,
      conversacion: miembro.conversacion,
      agente: miembro.agente,
      modelo: miembro.modelo,
      estado: miembro.estado,
      eliminado: miembro.eliminado,
      worktree: miembro.worktree ?? null,
      rama: miembro.rama ?? null,
      uso: info?.conversacion.uso ?? null,
      turnos: (mensajes.messages ?? []).filter((m) => m.autor?.proveedor).map(compacta),
    });
  }
  return { hormiguero, board, conversaciones };
}

/**
 * Espera al [done] del coordinador. Cada segundo muestrea el estado del turno de cada conversación
 * (de ahí salen las horas de inicio y fin de los turnos y si alguno pasó por la cola), guarda lo que
 * se sabe de los miembros (worktree y rama, que se borran al eliminarlos) y, la primera vez que ant y
 * bee están en turno a la vez, captura la pestaña Miembros.
 */
async function esperarDone(entorno, page, idCoord, cli) {
  const fin = Date.now() + PLAZO_MS;
  const porNombre = {}; // nombre → [{ ms, estado }]
  const conversacionDe = {}; // conversación → nombre
  const miembrosVistos = {}; // nombre → último registro del miembro
  const tarjetas = [];
  const coordTurnos = [];
  let captura = null;
  let muertoDesde = null;
  let vuelta = 0;
  let board = null;
  for (;;) {
    vuelta += 1;
    if (await apruebaTarjetas(page, tarjetas)) continue;
    const ahora = Date.now();
    const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
    const coord = snapshot.conversations.find((c) => c.conversacion.id === idCoord);
    const estado = coord?.turn?.state ?? "sin conversación";
    const fallo = coord?.turn?.state === "failed" ? `${coord.turn.kind}: ${coord.turn.message}` : null;
    if (coordTurnos.length === 0 || coordTurnos[coordTurnos.length - 1].estado !== estado) {
      coordTurnos.push({ ms: ahora, estado, fallo });
    }
    if (fallo && /login|iniciar? sesi|sesión|not logged/i.test(fallo)) {
      return { sesion: fallo, porNombre, miembrosVistos, tarjetas, coordTurnos };
    }
    const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
    for (const m of hormiguero?.miembros ?? []) {
      if (m.conversacion) conversacionDe[m.conversacion] = m.nombre;
      miembrosVistos[m.nombre] = { ...m };
    }
    for (const c of snapshot.conversations) {
      const nombre = c.conversacion.id === idCoord ? "coordinator" : conversacionDe[c.conversacion.id];
      if (!nombre) continue;
      (porNombre[nombre] ??= []).push({ ms: ahora, estado: c.turn?.state ?? "idle" });
    }
    // La captura de la ficha: ant y bee trabajando a la vez.
    const enTurno = (n) => porNombre[n]?.[porNombre[n].length - 1]?.estado === "running";
    if (!captura && enTurno("ant") && enTurno("bee")) {
      try {
        const ruta = await fotoMiembros(page, cli);
        captura = { ms: Date.now(), ruta, ant: "running", bee: "running" };
      } catch (error) {
        captura = { error: String(error).slice(0, 300) };
      }
    }
    if (vuelta % 3 === 1 || !board) {
      board = await coreCall(entorno, { type: "get_board", hormiguero: idCoord, since: 0, limit: 500 });
    }
    const done = board.posts.find((p) => p.autor === "coordinator" && p.texto.trim().startsWith("[done]"));
    if (done) {
      const tranquilos = await esperarTranquilos(entorno, idCoord);
      return { done, porNombre, miembrosVistos, tarjetas, coordTurnos, tranquilos, captura };
    }
    // El turno del coordinador terminó sin crear el enjambre: nada lo despertará ya.
    if (!hormiguero && (estado === "idle" || estado === "failed")) {
      muertoDesde ??= Date.now();
      if (Date.now() - muertoDesde > 150_000) {
        return { muerto: `el turno del coordinador terminó sin crear el enjambre (${estado})`, porNombre, miembrosVistos, tarjetas, coordTurnos, captura };
      }
    } else {
      muertoDesde = null;
    }
    if (Date.now() > fin) return { plazo: "agotado", porNombre, miembrosVistos, tarjetas, coordTurnos, captura };
    await espera(1_000);
  }
}

/** Espera a que ningún worker esté en un turno y el coordinador haya terminado el suyo. */
async function esperarTranquilos(entorno, idCoord) {
  const fin = Date.now() + TRANQUILOS_MS;
  for (;;) {
    const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
    const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
    const activos = (hormiguero?.miembros ?? []).filter((m) => !m.eliminado && m.papel === "worker" && m.estado === "trabajando");
    const coord = snapshot.conversations.find((c) => c.conversacion.id === idCoord);
    const ocupado = coord?.turn?.state === "running" || coord?.turn?.state === "queued";
    if (activos.length === 0 && !ocupado) return { trabajando: [] };
    if (Date.now() > fin) {
      return { trabajando: activos.map((m) => m.nombre), coordinador: ocupado ? "aún en turno" : "parado", plazo: "agotado" };
    }
    await espera(2_000);
  }
}

/** Las respuestas de la tabla de la tarea 2 que se sacan solas, y el texto para lo que lee una persona. */
function analiza({ carpeta, final, datos }) {
  const muestras = final.porNombre;
  const tr = Object.fromEntries(Object.entries(muestras).map(([n, m]) => [n, tramos(m)]));
  const respuestas = {};

  // 1. ¿ant y bee trabajaron a la vez? ¿alguno pasó por la cola?
  respuestas.ant_bee = {
    solape_ms: solape(tr.ant ?? [], tr.bee ?? []),
    paso_por_cola: { ant: pasoPorCola(muestras.ant ?? []), bee: pasoPorCola(muestras.bee ?? []) },
    resolucion_ms: 1000,
    trabajaron_a_la_vez: solape(tr.ant ?? [], tr.bee ?? []) > 0 && !pasoPorCola(muestras.ant ?? []) && !pasoPorCola(muestras.bee ?? []),
  };

  // 2. Las 20 líneas de counter.txt.
  const ruta = join(carpeta, "counter.txt");
  const texto = existsSync(ruta) ? readFileSync(ruta, "utf8") : "";
  respuestas.counter = { ...analizaContador(texto), contenido: texto };

  // 3. Qué add llevaron share (llamadas del coordinador).
  const coord = datos.conversaciones.find((c) => c.papel === "coordinador" || c.miembro === "coordinator");
  const llamadas = (coord?.turnos ?? []).flatMap((t) => t.herramientas);
  respuestas.adds = analizaAdds(llamadas, MIEMBROS);
  respuestas.adds_esperado_ok = ["wasp", "moth"].every((n) => respuestas.adds[n]?.workspace === "share");

  // 4. git en la carpeta del coordinador.
  const log = gitEn(carpeta, "log", "--format=%H|%P|%an|%s");
  const lista = parseLog(log);
  const lista_wt = gitEn(carpeta, "worktree", "list", "--porcelain");
  const worktrees = parseWorktrees(lista_wt);
  respuestas.git = {
    log,
    log_grafo: gitEn(carpeta, "log", "--graph", "--oneline", "--all"),
    worktree_list: gitEn(carpeta, "worktree", "list"),
    ramas: gitEn(carpeta, "branch", "-a", "-vv"),
    status: gitEn(carpeta, "status", "--short"),
    archivos_en_head: gitEn(carpeta, "ls-tree", "-r", "HEAD", "--name-only").split(/\r?\n/).filter(Boolean),
  };

  // 5. wasp: fusionado y worktree borrado.
  const wasp = final.miembrosVistos.wasp;
  const moth = final.miembrosVistos.moth;
  respuestas.wasp = {
    worktree: wasp?.worktree ?? null,
    rama: wasp?.rama ?? null,
    fusionado: respuestas.git.archivos_en_head.includes("wasp.txt"),
    worktree_borrado: wasp?.worktree ? !existsSync(wasp.worktree) && !worktrees.some((w) => w.ruta.replace(/\\/g, "/") === wasp.worktree.replace(/\\/g, "/")) : null,
    rama_borrada: wasp?.rama ? !respuestas.git.ramas.includes(wasp.rama) : null,
  };

  // 6. moth: sigue, con aviso del monitor.
  const posts = datos.board?.posts ?? [];
  const aviso = posts.filter((p) => /moth/.test(p.texto) && /sigue en/.test(p.texto) && /cambios sin confirmar/.test(p.texto));
  respuestas.moth = {
    worktree: moth?.worktree ?? null,
    rama: moth?.rama ?? null,
    worktree_sigue: moth?.worktree ? existsSync(moth.worktree) && worktrees.some((w) => w.ruta.replace(/\\/g, "/") === moth.worktree.replace(/\\/g, "/")) : null,
    aviso_cambios_sin_confirmar: aviso.length > 0,
    aviso: aviso.map((p) => ({ seq: p.seq, autor: p.autor, texto: p.texto })),
  };

  // 7. Commits en la rama del coordinador que no son la fusión. Una fusión sin avance rápido tiene
  //    dos padres; con avance rápido el commit de wasp queda en la rama, y esa lista es para leerla.
  const sinRaiz = lista.filter((c) => c.padres.length > 0);
  respuestas.commits_carpeta = {
    no_son_fusion: sinRaiz.filter((c) => c.padres.length < 2),
    fusiones: sinRaiz.filter((c) => c.padres.length >= 2),
    nota: "Con fusión de avance rápido (ff) el commit de wasp aparece en no_son_fusion: se comprueba con su autor/asunto y con log_grafo. Cualquier commit que no sea de wasp es un fallo.",
  };

  // Para leer: lo que publicó wasp sobre README.md y su commit (Codex en su sandbox).
  const waspConv = datos.conversaciones.find((c) => c.miembro === "wasp");
  const publicaciones = posts.filter((p) => p.autor === "wasp").map((p) => ({ seq: p.seq, texto: p.texto }));
  const llamadasWasp = (waspConv?.turnos ?? []).flatMap((t) => t.herramientas);
  const aGit = llamadasWasp.filter((h) => /git|commit/i.test(`${h.titulo ?? ""}${h.entrada}`));
  respuestas.wasp_para_leer = {
    publicaciones,
    menciona_cambio_sin_confirmar: publicaciones.some((p) => /cambio sin confirmar/i.test(p.texto)),
    llamadas_git: aGit.map((h) => ({ entrada: h.entrada.slice(0, 600), salida: h.salida.slice(0, 600), ok: h.ok })),
    errores_de_escritura_en_git: aGit
      .filter((h) => /permission denied|index\.lock|read-only|operation not permitted|access is denied|sandbox|denegado/i.test(h.salida))
      .map((h) => ({ entrada: h.entrada.slice(0, 300), salida: h.salida.slice(0, 600) })),
  };
  return respuestas;
}

// ---------------------------------------------------------------------------

/** Una ejecución completa: montar el enjambre, esperar el [done], medir, analizar y recoger. */
async function ejecutar(c) {
  const salida = join(DATOS, nombreCarpeta(c));
  mkdirSync(salida, { recursive: true });
  const guarda = (nombre, valor) => {
    writeFileSync(join(salida, nombre), `${JSON.stringify(valor, null, 2)}\n`);
    console.log(nombre, "guardado");
  };

  const entorno = entornoReal();
  repositorio(entorno.carpeta);
  const ventana = await entorno.open();
  const { page } = ventana;
  const resumen = {
    cli: c.cli,
    cli_coordinador: c.cliCoord,
    fecha: new Date().toISOString(),
    modo_permisos: MODO,
    modelo_coordinador: c.modeloCoord,
    modelos_worker: c.modelosWorker.slice(),
    mensaje: TAREA,
  };
  try {
    for (const cli of new Set([c.cli, c.cliCoord])) {
      const provider = await sondeo(entorno, cli);
      resumen[`proveedor_${cli}`] = provider && {
        estado: provider.estado,
        detalle: provider.detalle,
        modelos: provider.modelos.map((m) => m.id),
      };
      if (provider?.estado === "sin_instalar" || provider?.estado === "sin_sesion") {
        resumen.salto = `la CLI ${cli} está ${provider.estado}: no se intenta nada más`;
        return resumen;
      }
      (resumen.versiones ??= {})[cli] = version(cli);
    }

    await openConversation(page);
    await elegir(page, c.cliCoord, c.modeloCoord === "-" ? "" : c.modeloCoord);
    await chooseMode(page, MODO);
    await modoAnthill(page, c.cli, c.modelosWorker);
    const { snapshot: arranque } = await coreCall(entorno, { type: "get_snapshot" });
    const idCoord = arranque.conversations.find((x) => x.conversacion.forma_trabajo === "anthill")?.conversacion.id;
    if (!idCoord) throw new Error("no se encontró la conversación coordinadora");
    resumen.coordinador = idCoord;

    // Aquí empieza a gastar la CLI.
    resumen.enviado_ms = Date.now();
    await say(page, TAREA);
    const final = await esperarDone(entorno, page, idCoord, c.cli);
    resumen.total_ms = Date.now() - resumen.enviado_ms;
    resumen.tarjetas_aprobadas = final.tarjetas;
    resumen.captura_miembros = final.captura ?? null;
    guarda("muestras.json", final.porNombre);
    guarda("coordinador-turnos.json", final.coordTurnos);
    const datos = await recoger(entorno, idCoord);
    const tablero = { cli: c.cli, fecha: resumen.fecha, cabeza: datos.board?.cabeza ?? 0, posts: datos.board?.posts ?? [] };
    guarda("tablero.json", tablero);
    guarda("miembros.json", datos.hormiguero ?? final.miembrosVistos);
    guarda("conversaciones.json", datos.conversaciones);
    guarda(
      "turnos.json",
      Object.fromEntries(Object.entries(final.porNombre).map(([n, m]) => [n, { tramos: tramos(m), pasoPorCola: pasoPorCola(m) }])),
    );
    if (final.sesion) return { ...resumen, sesion: final.sesion };
    if (final.muerto) return { ...resumen, muerto: final.muerto };
    if (final.plazo) return { ...resumen, plazo: final.plazo };
    resumen.done = { seq: final.done.seq, ms: final.done.ms, texto: final.done.texto };
    resumen.tranquilos = final.tranquilos;
    resumen.respuestas = analiza({ carpeta: entorno.carpeta, final, datos: { ...datos, board: tablero } });
    return resumen;
  } catch (error) {
    resumen.error = String(error).slice(0, 800);
    return resumen;
  } finally {
    guarda("resumen.json", resumen);
    try {
      requestClose(ventana.child.pid);
      await waitDead(ventana.child.pid);
    } catch {
      // `dispose` se ocupa de lo que quede.
    }
    await ventana.browser.close().catch(() => {});
    entorno.dispose();
  }
}

const final = await ejecutar(configuracion());
console.log(JSON.stringify(final.respuestas ?? final, null, 2));
if (final.error || final.salto || final.sesion || final.plazo || final.muerto) process.exitCode = 1;
