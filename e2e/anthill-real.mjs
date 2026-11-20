// AH-15: un hormiguero con las CLIs de verdad, por la ventana (fase 15 del plan de Anthill). USA
// TOKENS del dueño: una sola ejecución por CLI, con la tarea de solo lectura de la ficha y un tope
// de 15 minutos. El repositorio de prueba es temporal y local, sin remoto: ningún push puede salir.
// De Agy nada (Q11). Si una CLI pide iniciar sesión, para: el login es del dueño.
//
// node anthill-real.mjs <cli> [modelo-coordinador] [modelo-worker...]
//   <cli>: claude, codex u opencode. «-» como modelo es el predeterminado de la CLI (fila sin modelo).
//   «fake» comprueba el guion de punta a punta con fake-agent, sin gastar nada: los mensajes son
//   guiones de orquesta en lugar de texto natural.
//   «sondear <cli>» abre la ventana, espera el sondeo de la CLI y lista sus modelos, sin conversación.
//
// Los datos van a docs/plan/anthill/datos/<cli>-<fecha>/ y las capturas a
// docs/plan/anthill/capturas-reales/, como dice la ficha.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { chooseMode, Entorno, openConversation, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const FECHA = "2026-11-19";
const DATOS = resolve(AQUI, "../docs/plan/anthill/datos");
const CAPTURAS = resolve(AQUI, "../docs/plan/anthill/capturas-reales");
const PLAZO_MS = 15 * 60_000;
const TRANQUILOS_MS = 60_000;
const TURNO_MS = 240_000;
// El del núcleo, crates/af-core/src/ipc.rs. El de orquestar-real.mjs (15) va viejo: no copiar.
const PROTOCOL = 51;

// La tarea de la ficha, tal cual, y la retirada final de los workers.
const TAREA =
  "/anthill Tarea de solo lectura. Un worker por archivo (a.txt, b.txt, c.txt) que cuente sus líneas, " +
  "y un verificador que compruebe los tres números. Dame al final los tres números.";
const RETIRO = "Retira a todos los workers del enjambre y termina tu turno.";

// El repositorio de prueba: tres archivos con un número distinto de líneas cada uno.
const ARCHIVOS = { "a.txt": 7, "b.txt": 12, "c.txt": 3 };

// Cómo se llama el ejecutable de cada CLI, para apuntar su versión. Agy no está: no se ejecuta.
const EJECUTABLES = { claude: "claude", codex: "codex", opencode: "opencode" };

const partes = process.argv.slice(2);
// El modo de permisos de la conversación. «solo_lectura» es el que pide la ficha; con Claude es
// incompatible (su modo plan bloquea las herramientas del tablero), y se puede pedir otro aquí.
const MODO = partes.find((p) => p.startsWith("modo="))?.slice(5) ?? "solo_lectura";
const argumentos = partes.filter((p) => !p.startsWith("modo="));
const espera = (ms) => new Promise((done) => setTimeout(done, ms));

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

function repositorio(dir) {
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  for (const [nombre, lineas] of Object.entries(ARCHIVOS)) {
    writeFileSync(
      join(dir, nombre),
      Array.from({ length: lineas }, (_, i) => `línea ${i + 1}`).join("\n") + "\n",
    );
  }
  git("add", "-A");
  git("commit", "-qm", "inicio");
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
  // Un modelo con niveles de esfuerzo deja el panel abierto para elegirlos: sin elegir ninguno,
  // Escape cierra y conserva el modelo, como haría quien no quiere tocar el esfuerzo.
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
    // «-» es la fila del predeterminado de la CLI, la que va sin modelo.
    const key = modelo === "-" ? cli : `${cli}:${modelo}`;
    await page.locator(`[data-testid="anthill-model"][data-key="${key}"]`).click();
  }
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  // Al marcar la casilla el foco cae al cuerpo, y el selector solo atiende Escape desde dentro:
  // se cierra con un clic fuera, como haría quien acaba de elegir.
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

// ---------------------------------------------------------------------------
// Los guiones de fake-agent: comprueban el propio guion de punta a punta sin gastar tokens.
// El coordinador recibe órdenes de orquesta; cada worker publica por su guion de encargo; el
// coordinador publica él mismo el [done] y retira a los cuatro al final.
// ---------------------------------------------------------------------------

const add = (name, brief) => ({ tool: "anthill", arguments: { action: "add", name, brief } });
const kill = (name) => ({ tool: "anthill", arguments: { action: "kill", name } });
const publica = (text) => ({ tool: "post_message", arguments: { text } });
const guion = (calls) => `orquesta ${JSON.stringify(calls)}`;

/** El encargo de un worker de prueba: cuenta un archivo y publica a @verificador con su guion. */
const encargoFake = (archivo, lineas) =>
  `Cuenta las líneas de ${archivo} y publica el resultado nombrando a @verificador. guion ${JSON.stringify([
    publica(`@verificador ${archivo} tiene ${lineas} líneas`),
  ])}`;

const GUION_FAKE = guion([
  { tool: "anthill", arguments: { action: "title", title: "prueba del guion" } },
  add("contador-a", encargoFake("a.txt", ARCHIVOS["a.txt"])),
  add("contador-b", encargoFake("b.txt", ARCHIVOS["b.txt"])),
  add("contador-c", encargoFake("c.txt", ARCHIVOS["c.txt"])),
  add(
    "verificador",
    `Comprueba los tres números y pasa el resultado a @coordinator. guion ${JSON.stringify([
      publica("@coordinator verificado: a.txt 7, b.txt 12, c.txt 3"),
    ])}`,
  ),
  publica("[done] los tres números: a.txt 7, b.txt 12, c.txt 3"),
]);

const RETIRO_FAKE = guion([
  kill("contador-a"),
  kill("contador-b"),
  kill("contador-c"),
  kill("verificador"),
]);

// ---------------------------------------------------------------------------

/** Una petición de permiso se rechaza: la tarea es de solo lectura y nada debe escribir. */
async function rechazaTarjetas(page, vistas) {
  const peticion = page.locator('[data-testid="inbox-item"][data-kind="approval"]').first();
  if (!(await peticion.isVisible().catch(() => false))) return false;
  vistas.push((await peticion.textContent())?.trim() ?? "");
  await peticion.getByTestId("inbox-deny").click();
  await espera(800);
  return true;
}

/** Los miembros vivos que no son el monitor ni el narrador. */
const vivos = (hormiguero) =>
  hormiguero?.miembros.filter((m) => !m.eliminado && m.papel === "worker") ?? [];

/** Qué dice el hilo de la conversación abierta: lo que contestó el coordinador. */
async function transcri(page) {
  try {
    return (await page.getByTestId("transcript").textContent())?.slice(-6000) ?? "";
  } catch {
    return "";
  }
}

/**
 * Espera a que el tablero tenga un [done] del coordinador. Devuelve lo que pasó y las muestras.
 * Una ejecución muerta se corta: el turno terminó sin crear el enjambre y ya nada lo despertará.
 */
async function esperarDone(entorno, page, idCoord) {
  const fin = Date.now() + PLAZO_MS;
  const muestras = [];
  const tarjetas = [];
  const turnos = [];
  let muertoDesde = null;
  let hiloVisto = "";
  for (;;) {
    if (await rechazaTarjetas(page, tarjetas)) continue;
    const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
    const coord = snapshot.conversations.find((c) => c.conversacion.id === idCoord);
    const estado = coord?.turn?.state ?? "sin conversación";
    const fallo = coord?.turn?.state === "failed" ? `${coord.turn.kind}: ${coord.turn.message}` : null;
    if (turnos.length === 0 || turnos[turnos.length - 1].estado !== estado) {
      turnos.push({ ms: Date.now(), estado, fallo });
    }
    if (fallo) {
      // Si la CLI pide iniciar sesión, se para: el login lo hace el dueño.
      if (/login|iniciar? sesi|sesión|not logged/i.test(fallo)) {
        return { sesion: fallo, muestras, tarjetas, turnos, transcri: hiloVisto };
      }
    }
    const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
    if (hormiguero) {
      muestras.push({
        ms: Date.now(),
        miembros: vivos(hormiguero).map((m) => [m.nombre, m.estado]),
      });
    }
    const board = await coreCall(entorno, {
      type: "get_board",
      hormiguero: idCoord,
      since: 0,
      limit: 200,
    });
    const done = board.posts.find((p) => p.autor === "coordinator" && p.texto.trim().startsWith("[done]"));
    if (done) {
      // Que nadie quede a mitad de un turno antes de medir y capturar.
      const tranquilos = await esperarTranquilos(entorno, idCoord);
      return { done, board, muestras, tarjetas, turnos, tranquilos };
    }
    // El turno del coordinador terminó sin crear el enjambre: nada lo despertará ya. Se apunta lo
    // que contestó y se espera un margen antes de cortar, por si el turno aún se está cerrando.
    if (!hormiguero && (estado === "idle" || estado === "failed")) {
      hiloVisto = hiloVisto || (await transcri(page));
      muertoDesde ??= Date.now();
      if (Date.now() - muertoDesde > 150_000) {
        return { muerto: `el turno del coordinador terminó sin crear el enjambre (${estado})`, muestras, tarjetas, turnos, transcri: hiloVisto };
      }
    } else {
      muertoDesde = null;
    }
    if (Date.now() > fin) return { plazo: "agotado", cabeza: board.cabeza, muestras, tarjetas, turnos, transcri: hiloVisto };
    await espera(2_500);
  }
}

/** Espera a que ningún worker esté en un turno y el coordinador haya terminado el suyo. */
async function esperarTranquilos(entorno, idCoord) {
  const fin = Date.now() + TRANQUILOS_MS;
  for (;;) {
    const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
    const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
    const activos = vivos(hormiguero).filter((m) => m.estado === "trabajando");
    const coord = snapshot.conversations.find((c) => c.conversacion.id === idCoord);
    const ocupado = coord?.turn?.state === "running" || coord?.turn?.state === "queued";
    if (activos.length === 0 && !ocupado) return { trabajando: [] };
    if (Date.now() > fin) {
      return {
        trabajando: activos.map((m) => m.nombre),
        coordinador: ocupado ? "aún en turno" : "parado",
        plazo: "agotado",
      };
    }
    await espera(2_000);
  }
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
        entrada: (parte.entrada ?? "").slice(0, 2000),
        salida: (parte.salida ?? "").slice(0, 2000),
        ok: parte.ok,
      });
    }
  }
  return {
    creado_ms: mensaje.creado_ms,
    autor: mensaje.autor,
    uso: mensaje.uso ?? null,
    texto,
    avisos,
    herramientas,
  };
}

/** El tablero, los miembros y cada conversación con sus turnos, tokens y llamadas. Sin enjambre,
 *  la conversación del coordinador sigue recogida: es lo que explicó un fallo. */
async function recoger(entorno, idCoord) {
  const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
  const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
  const board = hormiguero
    ? await coreCall(entorno, { type: "get_board", hormiguero: idCoord, since: 0, limit: 200 })
    : null;
  const miembros = hormiguero?.miembros ?? [
    (() => {
      const propia = snapshot.conversations.find((c) => c.conversacion.id === idCoord)?.conversacion;
      return {
        nombre: "coordinator",
        papel: "coordinador",
        conversacion: idCoord,
        agente: propia?.agente ?? "?",
        modelo: propia?.modelo ?? null,
        estado: null,
        eliminado: false,
      };
    })(),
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
      uso: info?.conversacion.uso ?? null,
      turnos: (mensajes.messages ?? []).filter((m) => m.autor?.proveedor).map(compacta),
    });
  }
  return { hormiguero, board, conversaciones };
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

/** Captura el panel; si el elemento no se estabiliza, la página entera. */
async function foto(page, cli, nombre) {
  const ruta = join(CAPTURAS, `${cli}-${nombre}.png`);
  try {
    await page.getByTestId("anthill-panel").screenshot({
      path: ruta,
      animations: "disabled",
      timeout: 15_000,
    });
  } catch {
    await page.screenshot({ path: ruta, animations: "disabled", timeout: 15_000 });
  }
}

/** Capturas del panel con un enjambre de verdad: Tablero, Miembros y Grafo. */
async function capturas(page, cli) {
  mkdirSync(CAPTURAS, { recursive: true });
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-panel")).toBeVisible();
  await panelA(page, 430);
  await espera(400);
  await foto(page, cli, "tablero");
  await page.getByTestId("anthill-tabs-miembros").click();
  await espera(400);
  await foto(page, cli, "miembros");
  await page.getByTestId("anthill-tabs-grafo").click();
  await espera(400);
  await foto(page, cli, "grafo");
}

/** Pide al coordinador que retire a todos los workers y espera a que lo haga. */
async function retirar(entorno, page, idCoord, mensaje) {
  const fin = Date.now() + TURNO_MS;
  await say(page, mensaje);
  for (;;) {
    const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
    const coord = snapshot.conversations.find((c) => c.conversacion.id === idCoord);
    const hormiguero = snapshot.hormigueros.find((h) => h.id === idCoord);
    const vivosAhora = vivos(hormiguero);
    const ocupado = coord?.turn?.state === "running" || coord?.turn?.state === "queued";
    if (vivosAhora.length === 0 && !ocupado) return { retirados: true };
    if (coord?.turn?.state === "failed") {
      return { retirados: vivosAhora.length === 0, fallo: coord.turn.message };
    }
    if (Date.now() > fin) {
      return { retirados: vivosAhora.length === 0, vivos: vivosAhora.map((m) => m.nombre) };
    }
    await espera(2_000);
  }
}

// ---------------------------------------------------------------------------

/** Una ejecución completa: montar el enjambre, esperar el [done], medir y recoger. */
async function ejecutar({ cli, modeloCoord, modelosWorker, fake, modo, tarea }) {
  const carpeta = join(DATOS, `${fake ? "fake" : cli}-${FECHA}`);
  mkdirSync(carpeta, { recursive: true });
  const guarda = (nombre, valor) => {
    writeFileSync(join(carpeta, nombre), `${JSON.stringify(valor, null, 2)}\n`);
    console.log(nombre, "guardado");
  };

  const entorno = fake ? new Entorno() : entornoReal();
  repositorio(entorno.carpeta);
  const ventana = await entorno.open();
  const { page } = ventana;
  const resumen = {
    cli: fake ? "fake" : cli,
    fecha: new Date().toISOString(),
    modo_permisos: modo,
    modelo_coordinador: modeloCoord,
    modelos_worker: modelosWorker.slice(),
  };
  try {
    // El sondeo dice si la CLI está y con sesión; sus modelos, si los da, dicen qué se puede elegir.
    if (!fake) {
      const provider = await sondeo(entorno, cli);
      resumen.proveedor = provider && {
        id: provider.id,
        estado: provider.estado,
        detalle: provider.detalle,
        ejecuta_en: provider.ejecuta_en,
        modelos: provider.modelos.map((m) => m.id),
        origen_modelos: provider.origen_modelos,
      };
      if (provider?.estado === "sin_instalar" || provider?.estado === "sin_sesion") {
        resumen.salto = `la CLI está ${provider.estado}: no se intenta nada más`;
        return resumen;
      }
      try {
        // Con shell: las CLIs de npm son .cmd/.ps1 y Node no las ejecuta sin él.
        resumen.version = execFileSync(`${EJECUTABLES[cli]} --version`, {
          encoding: "utf8",
          shell: true,
        }).trim();
      } catch (error) {
        resumen.version = `sin leer: ${String(error).slice(0, 120)}`;
      }
    } else {
      resumen.version = "fake-agent";
    }

    // 1. La conversación, el coordinador, el modo de permisos y el paso a Anthill.
    await openConversation(page);
    await elegir(page, fake ? "claude" : cli, modeloCoord === "-" ? "" : modeloCoord);
    await chooseMode(page, modo);
    await modoAnthill(page, fake ? "claude" : cli, modelosWorker);
    const { snapshot: arranque } = await coreCall(entorno, { type: "get_snapshot" });
    const coord = arranque.conversations.find((c) => c.conversacion.forma_trabajo === "anthill");
    const idCoord = coord?.conversacion.id;
    if (!idCoord) throw new Error("no se encontró la conversación coordinadora");
    resumen.coordinador = idCoord;

    // 2. La tarea. Aquí empieza a gastar la CLI.
    resumen.enviado_ms = Date.now();
    await say(page, fake ? (tarea ?? GUION_FAKE) : TAREA);

    // 3. Esperar al [done] del coordinador, con su tope.
    const final = await esperarDone(entorno, page, idCoord);
    resumen.total_ms = Date.now() - resumen.enviado_ms;
    guarda("estados.json", final.muestras);
    guarda("turnos.json", final.turnos);
    resumen.tarjetas_rechazadas = final.tarjetas;
    if (final.transcri) resumen.hilo_coordinador = final.transcri;
    if (final.sesion) {
      resumen.sesion = final.sesion;
      return resumen;
    }
    if (final.muerto) {
      resumen.muerto = final.muerto;
      const datos = await recoger(entorno, idCoord);
      guarda("tablero.json", { cli: resumen.cli, fecha: resumen.fecha, cabeza: 0, posts: [] });
      guarda("conversaciones.json", datos.conversaciones);
      return resumen;
    }
    if (final.plazo) {
      resumen.plazo = final.plazo;
      resumen.cabeza = final.cabeza;
      const datos = await recoger(entorno, idCoord);
      guarda("tablero.json", {
        cli: resumen.cli,
        fecha: resumen.fecha,
        cabeza: datos.board?.cabeza ?? 0,
        posts: datos.board?.posts ?? [],
      });
      guarda("miembros.json", datos.hormiguero);
      guarda("conversaciones.json", datos.conversaciones);
      return resumen;
    }
    resumen.done = { seq: final.done.seq, ms: final.done.ms, texto: final.done.texto };
    resumen.tranquilos = final.tranquilos;

    // 4. Capturas del panel con el enjambre real: Tablero, Miembros y Grafo.
    await capturas(page, fake ? "fake" : cli).catch((error) => {
      resumen.capturas_error = String(error).slice(0, 400);
    });

    // 5. La retirada de los workers, como pide la ficha, y los datos con el estado final: la
    //    lista de miembros es la de después de retirarlos y el coste incluye ese turno.
    const fuera = await retirar(entorno, page, idCoord, fake ? RETIRO_FAKE : RETIRO);
    resumen.retirada = fuera;

    // 6. Los datos: tablero, miembros y conversaciones con turnos, tokens y herramientas.
    const datos = await recoger(entorno, idCoord);
    guarda("tablero.json", {
      cli: resumen.cli,
      fecha: resumen.fecha,
      cabeza: datos.board?.cabeza ?? 0,
      posts: datos.board?.posts ?? [],
    });
    guarda("miembros.json", datos.hormiguero);
    guarda("conversaciones.json", datos.conversaciones);
    resumen.miembros_final = datos.hormiguero?.miembros.map((m) => ({
      nombre: m.nombre,
      papel: m.papel,
      estado: m.estado,
      eliminado: m.eliminado,
    }));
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

// ---------------------------------------------------------------------------

if (partes[0] === "sondear") {
  // Espera a que el sondeo recorra las CLIs y lista las tres que se pueden ejecutar. Sin tokens.
  const entorno = entornoReal();
  repositorio(entorno.carpeta);
  const ventana = await entorno.open();
  try {
    const lista = {};
    const fin = Date.now() + 180_000;
    for (;;) {
      const { snapshot } = await coreCall(entorno, { type: "get_snapshot" });
      const pendientes = ["claude", "codex", "opencode"].filter(
        (id) =>
          !lista[id] &&
          snapshot.providers.find((p) => p.id === id)?.estado !== "sin_comprobar",
      );
      for (const id of pendientes) {
        const provider = snapshot.providers.find((p) => p.id === id);
        lista[id] = {
          estado: provider.estado,
          detalle: provider.detalle,
          modelos: provider.modelos.map((m) => m.id),
          origen_modelos: provider.origen_modelos,
        };
      }
      const sinSaber = ["claude", "codex", "opencode"].filter((id) => !lista[id]);
      if (sinSaber.length === 0 || Date.now() > fin) break;
      await espera(2_000);
    }
    console.log(JSON.stringify(lista, null, 2));
  } finally {
    try {
      requestClose(ventana.child.pid);
      await waitDead(ventana.child.pid);
    } catch {
      // Da igual: `dispose` mata lo que quede.
    }
    await ventana.browser.close().catch(() => {});
    entorno.dispose();
  }
} else if (argumentos[0] === "fake" || argumentos[0] === "fake-muerto") {
  // «fake-muerto» manda una tarea que fake-agent no entiende como guion: comprueba que una
  // ejecución muerta se corta y guarda lo que pasó, sin gastar nada.
  const muerto = argumentos[0] === "fake-muerto";
  const final = await ejecutar({
    cli: "fake",
    modeloCoord: "",
    modelosWorker: ["sonnet"],
    fake: true,
    modo: MODO,
    tarea: muerto ? "solo responde" : undefined,
  });
  console.log(JSON.stringify(final, null, 2));
  if (final.error || final.salto || final.sesion || final.plazo || final.muerto) process.exitCode = 1;
} else if (argumentos.length > 0) {
  const [cli, modeloCoord, ...modelosWorker] = argumentos;
  const final = await ejecutar({ cli, modeloCoord, modelosWorker, fake: false, modo: MODO });
  console.log(JSON.stringify(final, null, 2));
  if (final.error || final.salto || final.sesion || final.plazo || final.muerto) process.exitCode = 1;
} else {
  console.log("node anthill-real.mjs <cli> [modelo-coordinador] [modelo-worker...] [modo=…]");
  process.exitCode = 2;
}
