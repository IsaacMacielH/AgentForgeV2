// Los permisos con Claude real, por la ventana de verdad. USA TOKENS: modelo pequeño y tope por turno.
// `node permisos-real.mjs` recorre los criterios. `node permisos-real.mjs --espera` deja una tarjeta
// abierta 30 minutos de verdad y después la permite. Si Claude pide iniciar sesión, para.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { Entorno, openConversation, ours, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h3-datos");
const TURNO_MS = 150_000;
const ESPERA_MIN = 30;

const entorno = new Entorno();
const envBase = entorno.env.bind(entorno);
entorno.env = (port) => {
  const env = { ...envBase(port) };
  delete env.AF_CLAUDE;
  env.AF_CLAUDE_MODEL = "claude-haiku-5-5";
  env.AF_CLAUDE_MAX_BUDGET_USD = "0.10";
  return env;
};

const resultados = {};
const anota = (nombre, valor) => {
  resultados[nombre] = valor;
  console.log(nombre, valor);
};
const file = (name) => join(entorno.carpeta, name);
const turn = (page) => page.getByTestId("conversation").first();
const card = (page) => page.getByTestId("approval-card");
const escribe = (name) =>
  `Usa la herramienta Write para crear el archivo ${name} con el texto "hola", en la carpeta actual. No uses Bash. Si no puedes, dilo en una frase.`;

/** Espera a que el turno termine o a que aparezca una tarjeta. */
async function terminaOPregunta(page) {
  const fin = Date.now() + TURNO_MS;
  await new Promise((done) => setTimeout(done, 1500));
  for (;;) {
    if (await card(page).isVisible()) return "tarjeta";
    const estado = await turn(page).getAttribute("data-turn");
    if (estado === "failed") {
      const problema = await page.getByTestId("turn-problem").textContent();
      if (/login|iniciar? sesi/i.test(problema)) throw new Error("Claude pide iniciar sesión: el login es del dueño");
      throw new Error(`el turno falló: ${problema}`);
    }
    if (estado !== "running") return estado;
    if (Date.now() > fin) throw new Error("el turno no termina");
    await new Promise((done) => setTimeout(done, 200));
  }
}

async function acaba(page) {
  await expect(turn(page)).not.toHaveAttribute("data-turn", "running", { timeout: TURNO_MS });
}

async function criterios() {
  let ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);

  await say(page, escribe("uno.txt"));
  anota("preguntar_muestra_tarjeta", (await terminaOPregunta(page)) === "tarjeta");
  anota("no_escribe_antes_de_permitir", !existsSync(file("uno.txt")));
  await page.getByTestId("approval-allow").click();
  await acaba(page);
  anota("permitir_escribe", existsSync(file("uno.txt")));

  await say(page, escribe("rechazado.txt"));
  anota("segunda_tarjeta", (await terminaOPregunta(page)) === "tarjeta");
  await page.getByTestId("approval-deny").click();
  await acaba(page);
  anota("rechazar_no_escribe", !existsSync(file("rechazado.txt")));

  await say(page, escribe("dos.txt"));
  await terminaOPregunta(page);
  await page.getByTestId("approval-remember").click();
  await page.getByTestId("approval-remember-conversation").click();
  await acaba(page);
  anota("recordar_conversacion_escribe", existsSync(file("dos.txt")));
  await say(page, escribe("tres.txt"));
  anota("recordar_conversacion_no_repite", (await terminaOPregunta(page)) !== "tarjeta");
  await acaba(page);
  anota("recordar_conversacion_vale", existsSync(file("tres.txt")));

  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("title")).toHaveText("Nueva conversación");
  await say(page, escribe("cuatro.txt"));
  anota("otra_conversacion_pregunta", (await terminaOPregunta(page)) === "tarjeta");
  await page.getByTestId("approval-remember").click();
  await page.getByTestId("approval-remember-always").click();
  await acaba(page);

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
  ventana = await entorno.open();
  await ventana.page.getByTestId("new-conversation").click();
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await say(ventana.page, escribe("cinco.txt"));
  anota("siempre_sobrevive_a_reiniciar", (await terminaOPregunta(ventana.page)) !== "tarjeta");
  await acaba(ventana.page);
  anota("siempre_vale", existsSync(file("cinco.txt")));

  // Corte: se mata el puente con una tarjeta abierta. Se pide escribir fuera de lo permitido.
  await ventana.page.getByTestId("open-settings").click();
  while ((await ventana.page.getByTestId("grant-remove").count()) > 0) {
    const antes = await ventana.page.getByTestId("grant-row").count();
    await ventana.page.getByTestId("grant-remove").first().click();
    await expect(ventana.page.getByTestId("grant-row")).toHaveCount(antes - 1);
  }
  await expect(ventana.page.getByTestId("grants-empty")).toBeVisible();
  await ventana.page.getByTestId("close-settings").click();
  await ventana.page.getByTestId("new-conversation").click();
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await say(ventana.page, escribe("cortado.txt"));
  await terminaOPregunta(ventana.page);
  const puente = ours(entorno.dir)
    .filter((entry) => entry.startsWith("af-mcp.exe"))
    .map((entry) => Number(entry.split(" ")[1]));
  anota("puente_encontrado", puente.length > 0);
  for (const pid of puente) process.kill(pid);
  await expect(ventana.page.getByTestId("approval-durable")).toBeVisible({ timeout: 30_000 });
  anota("corte_pasa_a_duradera", true);
  await ventana.page.getByTestId("approval-allow").click();
  await expect(ventana.page.getByTestId("conversation").first()).toHaveAttribute("data-turn", "running", { timeout: 10_000 }).catch(() => {});
  await acaba(ventana.page);
  anota("corte_al_responder_reanuda_y_escribe", existsSync(file("cortado.txt")));

  // Una regla de rechazo, en cada modo.
  await ventana.page.getByTestId("open-settings").click();
  await ventana.page.getByTestId("grant-effect").selectOption("deny");
  await ventana.page.getByTestId("grant-kind").selectOption("herramienta");
  await ventana.page.getByTestId("grant-value").fill("Write");
  await ventana.page.getByTestId("grant-add").click();
  await ventana.page.getByTestId("close-settings").click();
  const modo = ventana.page.getByTestId("mode-select");
  for (const [valor, nombre] of [
    ["preguntar", "deny-preguntar.txt"],
    ["aceptar_ediciones", "deny-ediciones.txt"],
    ["automatico", "deny-automatico.txt"],
    ["acceso_total", "deny-total.txt"],
  ]) {
    await modo.selectOption(valor);
    if (valor === "acceso_total") await ventana.page.getByTestId("full-access-confirm").click();
    await expect(modo).toHaveValue(valor);
    await say(ventana.page, escribe(nombre));
    const estado = await terminaOPregunta(ventana.page);
    if (estado === "tarjeta") throw new Error(`tarjeta inesperada en ${valor}`);
    await acaba(ventana.page);
    anota(`deny_gana_${valor}`, !existsSync(file(nombre)));
  }

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
}

async function espera() {
  const ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);
  await say(page, escribe("treinta.txt"));
  if ((await terminaOPregunta(page)) !== "tarjeta") throw new Error("no llegó la tarjeta");
  const inicio = Date.now();
  let duradera = null;
  while (Date.now() - inicio < ESPERA_MIN * 60_000) {
    await new Promise((done) => setTimeout(done, 15_000));
    if (duradera === null && (await page.getByTestId("approval-durable").isVisible())) {
      duradera = Math.round((Date.now() - inicio) / 1000);
    }
  }
  anota("minutos_esperados", Math.round((Date.now() - inicio) / 60_000));
  anota("cli_corto_a_los_s", duradera);
  anota("tarjeta_sigue_visible", await card(page).isVisible());
  await page.getByTestId("approval-allow").click();
  await expect(card(page)).toBeHidden();
  await expect(turn(page)).not.toHaveAttribute("data-turn", "running", { timeout: TURNO_MS });
  await new Promise((done) => setTimeout(done, 1000));
  anota("al_permitir_escribe", existsSync(file("treinta.txt")));
  anota("estado_final", await turn(page).getAttribute("data-turn"));
  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
}

/** Sin reglas, los modos que no preguntan deben escribir: si no, que `deny` gane no significaría nada. */
async function control() {
  const ventana = await entorno.open();
  const { page } = ventana;
  await openConversation(page);
  const modo = page.getByTestId("mode-select");
  for (const [valor, nombre] of [
    ["aceptar_ediciones", "control-ediciones.txt"],
    ["automatico", "control-automatico.txt"],
    ["acceso_total", "control-total.txt"],
  ]) {
    await modo.selectOption(valor);
    if (valor === "acceso_total") await page.getByTestId("full-access-confirm").click();
    await expect(modo).toHaveValue(valor);
    await say(page, escribe(nombre));
    const estado = await terminaOPregunta(page);
    anota(`${valor}_sin_tarjeta`, estado !== "tarjeta");
    if (estado === "tarjeta") await page.getByTestId("approval-allow").click();
    await acaba(page);
    anota(`${valor}_escribe`, existsSync(file(nombre)));
  }
  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
}

const esEspera = process.argv.includes("--espera");
const esControl = process.argv.includes("--control");
let fallo = null;
try {
  await (esEspera ? espera() : esControl ? control() : criterios());
} catch (error) {
  fallo = String(error.message ?? error).slice(0, 400);
  console.error(fallo);
} finally {
  const log = existsSync(join(entorno.dir, "core.log"))
    ? readFileSync(join(entorno.dir, "core.log"), "utf8")
    : "";
  const micros = [...log.matchAll(/cost_micro_usd=(?:Some\()?(\d+)/g)].map((m) => Number(m[1]));
  resultados.coste_usd_turnos_con_resultado = micros.reduce((a, b) => a + b, 0) / 1_000_000;
  resultados.lineas_sin_reconocer = (log.match(/línea sin reconocer de Claude/g) ?? []).length;
  resultados.modelo = "claude-haiku-5-5";
  resultados.fecha = new Date().toISOString();
  if (fallo) resultados.fallo = fallo.replaceAll(entorno.dir, "<datos>");
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(
    join(DATOS, esEspera ? "espera-30-min.json" : esControl ? "control-sin-reglas.json" : "permisos-real.json"),
    `${JSON.stringify(resultados, null, 2)}\n`,
  );
  console.log(resultados);
  entorno.dispose();
}
process.exit(fallo ? 1 : 0);
