// Una conversación de verdad con Claude desde la app instalada (H10-04). USA TOKENS: modelo pequeño y
// tope de 0,10 USD, un turno. Comprueba que el puente de permisos y las tarjetas funcionan fuera del árbol
// de compilación: la tarjeta tiene que llegar por el `af-mcp.exe` instalado. Instala en una carpeta
// temporal y desinstala al terminar. Si Claude pide iniciar sesión, queda anotado y se para.
//
// node instalado-real.mjs [instalador.exe]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCESO, NOMBRE, arrancar, desinstalar, entrada, espera, hasta, instalador, procesosEn } from "./instalacion.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h10-datos");
const TURNO_MS = 240_000;

const raiz = mkdtempSync(join(tmpdir(), "af-instalado-real-"));
const programa = join(raiz, "programa");
const datos = join(raiz, "datos");
const proyecto = join(raiz, "proyecto");
mkdirSync(datos);
mkdirSync(proyecto);
const env = { ...process.env };
for (const nombre of Object.keys(env)) {
  // Nada de las pruebas con fake-agent: las CLIs se descubren como en tu equipo.
  if (nombre.startsWith("AF_") || nombre.startsWith("FAKE_AGENT")) delete env[nombre];
}
Object.assign(env, {
  AF_DATA_DIR: datos,
  AF_PIPE: `\\\\.\\pipe\\af-instalado-real-${process.pid}`,
  AF_CLAUDE_MODEL: "claude-haiku-5-5",
  AF_CLAUDE_MAX_BUDGET_USD: "0.10",
  AF_NOTIFY_LOG: join(datos, "avisos.log"),
});
const ocupado = (turn) => /running|queued/.test(JSON.stringify(turn));
const resultado = {
  fecha: new Date().toISOString(),
  instalador: basename(instalador()),
  modelo: "claude-haiku-5-5",
  tope_usd_turno: 0.1,
};
let ventana;
try {
  if (existsSync(ACCESO) || entrada()) throw new Error(`${NOMBRE} ya está instalado: desinstálalo antes`);
  execFileSync(instalador(), ["/S", `/D=${programa}`], { env, stdio: "ignore" });
  const abierta = await arrancar(programa, env);
  ventana = abierta.ventana;
  const { nucleo } = abierta;

  // El descubrimiento tarda: se espera a que Claude deje de estar «sin comprobar», unos segundos como mucho.
  const buscar = async () =>
    (await nucleo.call({ type: "get_snapshot" })).snapshot.providers.find((p) => p.id === "claude");
  await hasta(buscar, 60_000, "que aparezca Claude");
  const descubierto = Date.now() + 30_000;
  let claude = await buscar();
  while (claude.estado === "sin_comprobar" && Date.now() < descubierto) {
    await espera(500);
    claude = await buscar();
  }
  resultado.claude = { estado: claude.estado, aviso: claude.aviso ?? null };
  if (claude.estado === "sin_sesion") {
    resultado.login = "Claude pide iniciar sesión: lo hace el dueño";
    throw new Error(resultado.login);
  }
  if (claude.estado === "sin_instalar") throw new Error("Claude no está instalado");

  const creada = await nucleo.call({ type: "create_conversation", folder: proyecto });
  const conversation = creada.info.conversacion.id;
  const agente = await nucleo.call({ type: "set_agent", conversation, agent: "claude", model: null });
  resultado.set_agent = agente.type;
  await nucleo.call({
    type: "send_message",
    conversation,
    text: "Prueba de AgentForge. Crea el archivo hola.txt en la carpeta de trabajo con el texto «instalado». Usa tu herramienta de escribir archivos. No hagas nada más.",
  });

  // El turno: cada tarjeta se acepta una vez, y se mira qué af-mcp la trajo.
  const tarjetas = [];
  const mcp = new Set();
  const fin = Date.now() + TURNO_MS;
  await espera(1500);
  for (;;) {
    for (const linea of procesosEn(programa)) if (linea.startsWith("af-mcp.exe")) mcp.add("instalado");
    const foto = (await nucleo.call({ type: "get_snapshot" })).snapshot;
    const propias = foto.approvals.filter((aprobacion) => aprobacion.conversation === conversation);
    for (const aprobacion of propias) {
      tarjetas.push({ herramienta: aprobacion.tool, resumen: aprobacion.summary });
      await nucleo.call({
        type: "resolve_approval",
        approvals: [aprobacion.id],
        decision: { type: "allow", remember: null },
      });
    }
    const info = foto.conversations.find((c) => c.conversacion.id === conversation);
    if (!propias.length && info && !ocupado(info.turn)) {
      resultado.turno = info.turn;
      break;
    }
    if (Date.now() > fin) {
      resultado.turno = "plazo agotado";
      break;
    }
    await espera(400);
  }
  resultado.tarjetas = tarjetas;
  resultado.af_mcp_desde_la_instalacion = mcp.has("instalado");
  const archivo = join(proyecto, "hola.txt");
  resultado.archivo = existsSync(archivo) ? readFileSync(archivo, "utf8").trim() : null;
  const pagina = await nucleo.call({ type: "get_messages", conversation, before: null, limit: 10 });
  resultado.respuesta = JSON.stringify(pagina.messages?.at(-1)?.partes ?? []).slice(0, 600);
  nucleo.cerrar();
  resultado.ok = tarjetas.length > 0 && resultado.archivo?.includes("instalado");
} catch (error) {
  resultado.error = String(error?.stack ?? error).slice(0, 1200);
} finally {
  ventana?.kill();
  if (existsSync(join(programa, "uninstall.exe"))) {
    try {
      await desinstalar(programa, env);
    } catch {}
  }
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(join(DATOS, "instalado-real.json"), `${JSON.stringify(resultado, null, 2)}\n`);
  console.log(JSON.stringify(resultado, null, 2));
  await espera(1000);
  rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  process.exitCode = resultado.ok ? 0 : 1;
}
