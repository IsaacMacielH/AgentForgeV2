// Lanza turnos de Claude en WSL y resume lo que ocurrió. Ver H0-11 en docs/roadmap/h0.md.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
export const DATOS = process.env.H0_DATOS ?? resolve(AQUI, "../../docs/roadmap/h0-datos");
export const MODELO = "claude-haiku-5-5";

/** Traduce una ruta de Windows a la que ve WSL (D:\x → /mnt/d/x). */
export const aLinux = (p) => p.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replace(/\\/g, "/");

export function descubrir() {
  // Sin terminal, el PATH de WSL puede dar antes la CLI de Windows (/mnt/c/...), que no tiene
  // sesión: se usa siempre la instalación de Linux.
  const wsl = (...a) => execFileSync("wsl.exe", ["-d", "Ubuntu", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const datos = wsl("bash", "-lc", 'echo "AF_HOME=$HOME"; echo "AF_PATH=$PATH"');
  const home = /AF_HOME=(.*)/.exec(datos)?.[1]?.trim();
  const path = /AF_PATH=(.*)/.exec(datos)?.[1]?.trim();
  const bin = `${home}/.local/bin/claude`;
  const version = /(\d+\.\d+\.\d+) \(Claude Code\)/.exec(wsl("--exec", bin, "--version"))?.[1];
  if (!version) throw new Error("no se encuentra claude en WSL");
  return { path: `${home}/.local/bin:${path}`, bin, version };
}

export function carpetaEjecucion(nombre) {
  const raiz = join(tmpdir(), "af-h0", `${nombre}-${Date.now()}`);
  mkdirSync(raiz, { recursive: true });
  return raiz;
}

/** Quita rutas locales de lo que se va a guardar. */
export function limpiador(raiz) {
  const linux = aLinux(raiz);
  return (texto) => (texto ?? "").split(raiz).join("<TMP>").split(raiz.replace(/\\/g, "/")).join("<TMP>").split(linux).join("<TMP>").replace(/\/home\/[^/\s]+/g, "<HOME>").replace(/C:\\Users\\[^\\\s]+/gi, "<HOME>").replace(/\/mnt\/c\/Users\/[^/\s]+/g, "<HOME>");
}

export class Presupuesto {
  constructor(tope) {
    this.tope = tope;
    this.gastado = 0;
  }
  sumar(c) {
    this.gastado += c ?? 0;
    if (this.gastado > this.tope) throw new Error(`presupuesto superado: ${this.gastado.toFixed(3)} USD`);
  }
}

/** Un turno: sin shell, argumentos estructurados y prompt por stdin seguido de EOF. */
export async function turno(entorno, { cwd, prompt, policy = "allow", sources = "user", addDirs = [], sessionId, resume, salidaBruta, presupuesto }) {
  const trabajo = carpetaEjecucion("turno");
  const log = join(trabajo, "approve.ndjson");
  const mcp = join(trabajo, "mcp.json");
  writeFileSync(
    mcp,
    JSON.stringify({
      mcpServers: {
        agentforge: {
          type: "stdio",
          command: "/usr/bin/node",
          args: [aLinux(join(AQUI, "approve-mcp.mjs"))],
          env: { AF_POLICY: policy, AF_APPROVE_LOG: aLinux(log) },
          timeout: 2147483647,
        },
      },
    }),
  );
  const args = [
    "-d", "Ubuntu", "--cd", cwd, "--exec", "env", `PATH=${entorno.path}`, entorno.bin,
    "-p", "--output-format", "stream-json", "--verbose",
    "--permission-mode", "manual",
    "--permission-prompts", "host", "--permission-prompt-tool", "mcp__agentforge__approve",
    "--mcp-config", aLinux(mcp),
    "--setting-sources", sources,
    "--model", MODELO, "--effort", "low", "--max-budget-usd", "0.10",
  ];
  if (sessionId) args.push("--session-id", sessionId);
  if (resume) args.push("-r", resume);
  for (const d of addDirs) args.push("--add-dir", d);

  const t0 = Date.now();
  const hijo = spawn("wsl.exe", args, { stdio: ["pipe", "pipe", "pipe"] });
  hijo.stdin.end(prompt);

  let resto = "";
  let stderr = "";
  const r = { t_init_ms: null, t_primer_assistant_ms: null, tool_uses: [], eventos: [] };
  const tratar = (linea) => {
    if (!linea.trim()) return;
    if (salidaBruta) appendFileSync(salidaBruta, linea + "\n");
    let e;
    try {
      e = JSON.parse(linea);
    } catch {
      return;
    }
    const ahora = Date.now() - t0;
    if (e.type === "system" && e.subtype === "init") {
      r.t_init_ms ??= ahora;
      r.init = { permissionMode: e.permissionMode, session_id: e.session_id, cwd: e.cwd, claves: Object.keys(e), additional: e.additionalDirectories ?? e.additional_directories ?? null };
    } else if (e.type === "assistant") {
      r.t_primer_assistant_ms ??= ahora;
      for (const b of e.message?.content ?? []) {
        if (b.type === "tool_use") r.tool_uses.push({ id: b.id, name: b.name, t: t0 + ahora });
        if (b.type === "text") r.texto = (r.texto ?? "") + b.text;
      }
    } else if (e.type === "result") {
      r.resultado = { subtype: e.subtype, is_error: e.is_error, session_id: e.session_id, coste_usd: e.total_cost_usd, turnos: e.num_turns, denegaciones: (e.permission_denials ?? []).map((d) => d.tool_name), texto: e.result };
    }
  };
  hijo.stdout.on("data", (b) => {
    resto += b.toString("utf8");
    const lineas = resto.split("\n");
    resto = lineas.pop();
    lineas.forEach(tratar);
  });
  hijo.stderr.on("data", (b) => (stderr += b.toString("utf8")));
  const codigo = await new Promise((ok) => hijo.on("close", ok));
  tratar(resto);
  r.duracion_ms = Date.now() - t0;
  r.codigo_salida = codigo;
  r.stderr = stderr.slice(0, 400);
  r.tarjetas = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  presupuesto?.sumar(r.resultado?.coste_usd);
  return r;
}

/** Lo que se guarda de un turno: sin rutas personales ni datos de sesión. */
export function resumen(r, limpio) {
  const usos = new Map(r.tool_uses.map((u) => [u.id, u.t]));
  return {
    modo_init: r.init?.permissionMode ?? null,
    tarjetas: r.tarjetas.map((c) => ({
      tool_name: c.tool_name,
      input_keys: c.input_keys,
      con_tool_use_id: Boolean(c.tool_use_id),
      otros_campos: c.otros,
      ms_desde_tool_use: c.tool_use_id && usos.has(c.tool_use_id) ? c.t - usos.get(c.tool_use_id) : null,
    })),
    n_tarjetas: r.tarjetas.length,
    herramientas: r.tool_uses.map((u) => u.name),
    denegaciones: r.resultado?.denegaciones ?? [],
    resultado: r.resultado?.subtype ?? "sin_result",
    is_error: r.resultado?.is_error ?? null,
    codigo_salida: r.codigo_salida,
    coste_usd: r.resultado?.coste_usd ?? null,
    duracion_ms: r.duracion_ms,
    t_init_ms: r.t_init_ms,
    t_primer_assistant_ms: r.t_primer_assistant_ms,
    texto_final: limpio((r.resultado?.texto ?? r.texto ?? "").slice(0, 280)),
    stderr: limpio(r.stderr),
  };
}

export function guardar(nombre, datos) {
  mkdirSync(DATOS, { recursive: true });
  const p = join(DATOS, nombre);
  writeFileSync(p, JSON.stringify(datos, null, 2) + "\n");
  return p;
}
