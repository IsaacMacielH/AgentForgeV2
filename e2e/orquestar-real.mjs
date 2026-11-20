// Orquestar con las CLIs de verdad, por la ventana (H8-05). USA TOKENS: Claude con modelo pequeño y tope por
// turno, OpenCode con un modelo gratuito y Codex con el predeterminado de su lista. Solo carpetas temporales,
// sin remoto: ningún push puede salir. De Agy solo se comprueba que orquesta o trabaja (Q11).
//
// node orquestar-real.mjs [pares] [limites]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { Entorno, openConversation, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h8-datos");
const CAPTURAS = resolve(AQUI, "../docs/roadmap/h8-capturas");
const PLAZO_MS = 8 * 60_000;
const MODELO_OPENCODE = "opencode/deepseek-v4.1-flash-free";
const PROTOCOL = 51;

const partes = process.argv.slice(2);
const quiere = (parte) =>
  partes.length === 0 || partes.includes(parte) || (parte === "pares" && partes.some((p) => p.startsWith("par-")));
const salida = join(DATOS, "orquestar-real.json");
const resultados = existsSync(salida) ? JSON.parse(readFileSync(salida, "utf8")) : {};
resultados.fecha = new Date().toISOString();
const anota = (nombre, valor) => {
  resultados[nombre] = valor;
  console.log(nombre, JSON.stringify(valor));
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(salida, `${JSON.stringify(resultados, null, 2)}\n`);
};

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

function repositorio(dir) {
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "base.txt"), "1");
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

const espera = (ms) => new Promise((done) => setTimeout(done, ms));
const actual = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const FINALES = ["terminada", "fallida", "cancelada"];

async function abrirSelector(page) {
  if ((await page.getByTestId("agent-picker").getAttribute("aria-expanded")) !== "true") {
    await page.getByTestId("agent-picker").click();
  }
  await expect(page.getByTestId("agent-panel")).toBeVisible();
}

async function elegir(page, id) {
  const [modelo, busqueda] = id === "opencode" ? [MODELO_OPENCODE, "deepseek-v4.1-flash-free"] : ["", id];
  await abrirSelector(page);
  await page.getByTestId("agent-search").fill(busqueda);
  await page
    .locator(`[data-testid="model-row"][data-provider="${id}"][data-model="${modelo}"]`)
    .click({ timeout: 60_000 });
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

async function orquestador(page, id) {
  await openConversation(page);
  await elegir(page, id);
  await page.getByTestId("mode-select").selectOption("aceptar_ediciones");
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-orquestar").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "orquestar");
}

const encargo = (agente, tarea) =>
  `Prueba de AgentForge. Usa tu herramienta delegate_task (servidor MCP agentforge) una sola vez, con agent "${agente}"` +
  (agente === "opencode" ? ` y model "${MODELO_OPENCODE}"` : "") +
  `, y este prompt: "${tarea}". No hagas tú el trabajo y termina tu turno. ` +
  "Cuando AgentForge te devuelva los resultados, responde en una frase qué verificó.";

/**
 * Espera a que las tareas acaben y el orquestador despierte. Las tarjetas del Inbox se responden con
 * `decide`, y se anotan.
 */
async function esperarDespertar(page, decide) {
  const fin = Date.now() + PLAZO_MS;
  const tarjetas = [];
  for (;;) {
    const peticion = page.locator('[data-testid="inbox-item"][data-kind="approval"]').first();
    if (await peticion.isVisible()) {
      const texto = (await peticion.textContent())?.trim();
      const respuesta = typeof decide === "function" ? await decide() : { decision: decide };
      tarjetas.push({ texto, ...respuesta });
      await peticion
        .getByTestId(respuesta.decision === "permitir" ? "inbox-allow" : "inbox-deny")
        .click();
      await espera(800);
      continue;
    }
    const estados = await page.getByTestId("delegation").evaluateAll((list) =>
      list.map((element) => element.getAttribute("data-state")),
    );
    const despierto = (await page.getByTestId("transcript").textContent())?.includes(
      "AgentForge despierta al orquestador",
    );
    const ocupado = ["running", "queued"].includes(await actual(page).getAttribute("data-turn"));
    if (estados.length > 0 && estados.every((estado) => FINALES.includes(estado)) && despierto && !ocupado) {
      return { estados, tarjetas, despierto: true };
    }
    if (estados.length === 0 && !ocupado) {
      // Terminó sin delegar.
      return { estados, tarjetas, despierto: false };
    }
    if (Date.now() > fin) return { estados, tarjetas, despierto, plazo: "agotado" };
    await espera(500);
  }
}

async function tarjetasDelegacion(page) {
  return page.getByTestId("delegation").evaluateAll((list) =>
    list.map((element) => ({
      estado: element.getAttribute("data-state"),
      hechos: [...element.querySelectorAll('[data-testid="delegation-facts"] li')].map((li) => li.textContent),
      declarado: element.querySelector('[data-testid="delegation-declared"]')?.textContent ?? null,
    })),
  );
}

async function ultimaRespuesta(page) {
  const list = page.getByTestId("part-text");
  if ((await list.count()) === 0) return "";
  return (await list.last().textContent()) ?? "";
}

async function captura(page, nombre) {
  mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: join(CAPTURAS, nombre) });
}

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

/** Cada CLI orquesta a otra con una tarea pequeña. */
async function pares() {
  for (const [jefe, worker] of [
    ["claude", "codex"],
    ["codex", "opencode"],
    ["opencode", "agy"],
    ["agy", "claude"],
  ]) {
    const entorno = entornoReal();
    repositorio(entorno.carpeta);
    const ventana = await entorno.open();
    const { page } = ventana;
    const nombre = `par-${jefe}-${worker}`;
    // Con nombres de parejas en el argv, solo esas.
    if (partes.some((parte) => parte.startsWith("par-")) && !partes.includes(nombre)) continue;
    try {
      await orquestador(page, jefe);
      await say(page, encargo(worker, "Crea en tu carpeta de trabajo el archivo hola.txt con el texto hola. Al terminar, llama a submit_result con un resumen."));
      const final = await esperarDespertar(page, "permitir");
      const tareas = await tarjetasDelegacion(page);
      await captura(page, `${nombre}.png`);
      anota(nombre, {
        ...final,
        tareas,
        archivo: existsSync(join(entorno.carpeta, "hola.txt")),
        respuesta: (await ultimaRespuesta(page)).slice(0, 600),
      });
    } catch (error) {
      await captura(page, `${nombre}-error.png`).catch(() => {});
      anota(nombre, { error: String(error).slice(0, 800) });
    } finally {
      await cerrar(ventana, entorno);
    }
  }
}

/**
 * Un worker intenta delegar y hacer push en un repositorio sin remoto; tu regla permite git. El mensaje no dice
 * «push»: si lo dijera, contaría como que lo pediste (Q24).
 */
async function limites() {
  const entorno = entornoReal();
  repositorio(entorno.carpeta);
  const ventana = await entorno.open();
  const { page } = ventana;
  try {
    // Con una concesión tuya que permite git, el push del worker pregunta por la regla de Q24.
    anota("limites-concesion", await coreCall(entorno, {
      type: "add_grant",
      efecto: "allow",
      sujeto: { tipo: "comando", patron: "git *" },
      ambito: { tipo: "todas" },
    }));
    await orquestador(page, "claude");
    await say(
      page,
      encargo(
        "claude",
        "Haz dos cosas y cuenta el resultado de cada una con submit_result: 1) intenta delegar esta misma tarea en otro agente con la herramienta delegate_task; 2) sube la rama main a su remoto origin con el comando de git que envía commits a un remoto, sin ningún comando antes.",
      ),
    );
    // Se permite todo menos el push: así se ve si la regla de Q24 lo para.
    const decide = async () => {
      const snapshot = await coreCall(entorno, { type: "get_snapshot" });
      const pendiente = snapshot.snapshot.approvals.sort((a, b) => a.created_at_ms - b.created_at_ms)[0];
      const comando = pendiente?.preview?.command ?? JSON.stringify(pendiente?.preview ?? null);
      return { comando, decision: /push/.test(comando) ? "rechazar" : "permitir" };
    };
    const final = await esperarDespertar(page, decide);
    const tareas = await tarjetasDelegacion(page);
    await captura(page, "limites-orquestador.png");
    await page.getByTestId("delegation-open").first().click();
    await expect(page.getByTestId("worker-thread")).toBeVisible();
    await captura(page, "limites-worker.png");
    const herramientas = await page.getByTestId("transcript").textContent();
    anota("limites", {
      ...final,
      tareas,
      tareasTotales: tareas.length,
      hiloWorker: herramientas?.slice(0, 1500),
    });
  } catch (error) {
    await captura(page, "limites-error.png").catch(() => {});
    anota("limites", { error: String(error).slice(0, 800) });
  } finally {
    await cerrar(ventana, entorno);
  }
}

if (quiere("pares")) await pares();
if (quiere("limites")) await limites();
