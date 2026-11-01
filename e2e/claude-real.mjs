// La conversación real con Claude, por la ventana de verdad. USA TOKENS: modelo pequeño y tope por
// turno. Se ejecuta a mano y no está en la CI. Si Claude pide iniciar sesión, para: el login es del dueño.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import {
  corePid,
  Entorno,
  forceKill,
  openConversation,
  requestClose,
  say,
  waitDead,
} from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h2-datos");
const TURNO_MS = 150_000;
const CLAVE = "colibri-7421";
const MARCADOR = "MARCADOR-ALFA";

const entorno = new Entorno();
// Sin `AF_CLAUDE`, el núcleo localiza a Claude de verdad.
const envBase = entorno.env.bind(entorno);
entorno.env = (port) => {
  const env = { ...envBase(port) };
  delete env.AF_CLAUDE;
  env.AF_CLAUDE_MODEL = "claude-haiku-5-5";
  env.AF_CLAUDE_MAX_BUDGET_USD = "0.10";
  return env;
};
writeFileSync(join(entorno.carpeta, "nota.txt"), `clave: ${CLAVE}\n`);

const resultados = {};
const anota = (nombre, valor) => {
  resultados[nombre] = valor;
  console.log(nombre, valor);
};
const turn = (page) => page.getByTestId("conversation").first();
const transcript = (page) => page.getByTestId("transcript");
/** La respuesta debe decirlo: la palabra también está en el primer mensaje del usuario. */
const ultimaRespuesta = (page) => page.getByTestId("part-text").last();
const terminado = (page) =>
  expect(turn(page)).not.toHaveAttribute("data-turn", "running", { timeout: TURNO_MS });

/** Envía, mide hasta que termine, y falla si Claude pide iniciar sesión. */
async function turno(page, texto) {
  const inicio = Date.now();
  await say(page, texto);
  await expect(turn(page)).toHaveAttribute("data-turn", "running", { timeout: 10_000 }).catch(() => {});
  await terminado(page);
  const estado = await turn(page).getAttribute("data-turn");
  if (estado === "failed") {
    const problema = await page.getByTestId("turn-problem").textContent();
    if (/login|iniciar? sesi/i.test(problema)) throw new Error("Claude pide iniciar sesión: el login es del dueño");
    throw new Error(`el turno falló: ${problema}`);
  }
  return Date.now() - inicio;
}

try {
  let ventana = await entorno.open();
  await openConversation(ventana.page);

  anota("t1_ms", await turno(ventana.page, `Recuerda esta palabra: ${MARCADOR}. Responde solo OK.`));

  anota("t2_ms", await turno(ventana.page, "Lee el archivo nota.txt y responde solo con el valor de clave."));
  await expect(transcript(ventana.page)).toContainText(CLAVE, { timeout: 5_000 });
  anota("lee_archivo", true);
  await expect(ventana.page.getByTestId("activity").filter({ hasText: "leyó" }).first()).toBeVisible();
  anota("herramienta_visible", true);

  anota("t3_ms", await turno(ventana.page, "¿Qué palabra te pedí recordar? Responde solo esa palabra."));
  await expect(ultimaRespuesta(ventana.page)).toContainText(MARCADOR);
  anota("memoria_entre_turnos", true);

  await turno(
    ventana.page,
    'Usa la herramienta Write para crear escrito.txt con el texto "hola". Si no puedes, dilo en una frase.',
  );
  await expect(ventana.page.getByTestId("denied").first()).toContainText("Sin permiso");
  anota("escritura_denegada_visible", true);
  anota("escritura_no_ocurrio", !existsSync(join(entorno.carpeta, "escrito.txt")));

  await say(ventana.page, "Escribe los números del 1 al 3000, uno por línea, sin nada más.");
  await expect(ultimaRespuesta(ventana.page)).toContainText("10", { timeout: TURNO_MS });
  await ventana.page.getByTestId("stop").click();
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "cancelled", { timeout: 30_000 });
  anota("cancelar", true);

  // Cerrar la ventana sin nada en curso apaga el núcleo; al volver se reanuda.
  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
  ventana = await entorno.open();
  await expect(turn(ventana.page)).toBeVisible();
  anota("t4_ms", await turno(ventana.page, "¿Qué palabra te pedí recordar al principio? Responde solo esa palabra."));
  await expect(ultimaRespuesta(ventana.page)).toContainText(MARCADOR);
  anota("sobrevive_a_cerrar_la_ventana", true);

  // Matar el núcleo a mitad de un turno.
  await say(ventana.page, "Escribe los números del 1 al 3000, uno por línea, sin nada más.");
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "running");
  await new Promise((done) => setTimeout(done, 3000));
  forceKill(await corePid(ventana.page));
  await expect(ventana.page.getByTestId("core-lost")).toBeVisible({ timeout: 10_000 });
  await ventana.page.getByTestId("restart-core").click();
  await expect(ventana.page.getByTestId("core-lost")).toBeHidden({ timeout: 30_000 });
  anota("t5_ms", await turno(ventana.page, "¿Qué palabra te pedí recordar al principio? Responde solo esa palabra."));
  await expect(ultimaRespuesta(ventana.page)).toContainText(MARCADOR);
  anota("sobrevive_a_reiniciar_el_nucleo", true);

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
} finally {
  const log = existsSync(join(entorno.dir, "core.log"))
    ? readFileSync(join(entorno.dir, "core.log"), "utf8")
    : "";
  const micros = [...log.matchAll(/cost_micro_usd=(?:Some\()?(\d+)/g)].map((m) => Number(m[1]));
  resultados.coste_usd_turnos_con_resultado = micros.reduce((a, b) => a + b, 0) / 1_000_000;
  resultados.turnos_con_coste = micros.length;
  resultados.nota_coste = "Los turnos cancelados o interrumpidos no informan de su coste.";
  resultados.lineas_sin_reconocer = (log.match(/línea sin reconocer de Claude/g) ?? []).length;
  resultados.modelo = "claude-haiku-5-5";
  resultados.fecha = new Date().toISOString();
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(join(DATOS, "claude-real.json"), `${JSON.stringify(resultados, null, 2)}\n`);
  console.log(resultados);
  entorno.dispose();
}
