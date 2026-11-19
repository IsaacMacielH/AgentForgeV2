// Anthill en la interfaz (AH-10, AH-14 y AH-20): los modelos de worker de una conversación, su
// narrador, su forma de trabajo y la orden `/anthill`; y lo que el hilo y la barra lateral dicen del
// enjambre. Lógica pura, sin React: la usan el compositor, su selector, el hilo y la barra lateral.
import type { EquipoAnthill } from "./generated/EquipoAnthill";
import type { FormaTrabajo } from "./generated/FormaTrabajo";
import type { Hormiguero } from "./generated/Hormiguero";
import type { Miembro } from "./generated/Miembro";
import type { ModeloWorker } from "./generated/ModeloWorker";
import type { ShownRow } from "./turns";

/** El prefijo de la orden. */
const SLASH = "/anthill";

/**
 * Un modelo de worker como texto, igual que `model_key` del núcleo (3.2 de la guía): «claude:sonnet»
 * o «claude» si no pide modelo.
 */
export function modelKey(model: ModeloWorker): string {
  return model.modelo === null ? model.agente : `${model.agente}:${model.modelo}`;
}

/** Si son el mismo modelo: la misma CLI y el mismo modelo. El esfuerzo no los distingue. */
export function sameModel(a: ModeloWorker, b: ModeloWorker): boolean {
  return modelKey(a) === modelKey(b);
}

/** Quita el modelo si está; si no, lo añade al final. */
export function toggleModel(list: ModeloWorker[], model: ModeloWorker): ModeloWorker[] {
  return list.some((candidate) => sameModel(candidate, model))
    ? list.filter((candidate) => !sameModel(candidate, model))
    : [...list, model];
}

/** Lo pone el primero: el primero marcado es el que usa un worker si no pide otro. */
export function makeDefault(list: ModeloWorker[], model: ModeloWorker): ModeloWorker[] {
  return [model, ...list.filter((candidate) => !sameModel(candidate, model))];
}

/** El equipo tras marcar o desmarcar un modelo: si el narrador usaba el quitado, se apaga. */
export function pickModel(value: EquipoAnthill, model: ModeloWorker): EquipoAnthill {
  const modelos = toggleModel(value.modelos, model);
  const narrador =
    value.narrador !== null && modelos.some((candidate) => sameModel(candidate, value.narrador!))
      ? value.narrador
      : null;
  return { modelos, narrador };
}

/** El equipo tras encender o apagar el narrador. Encendido sin elegir, el primero marcado. */
export function toggleNarrador(value: EquipoAnthill): EquipoAnthill {
  if (value.narrador !== null) return { modelos: value.modelos, narrador: null };
  return { modelos: value.modelos, narrador: value.modelos[0] ?? null };
}

/** El texto del botón de la forma de trabajo. */
export function modeLabel(forma: FormaTrabajo, roles: number, models: number): string {
  if (forma === "directo") return "Directo";
  if (forma === "orquestar") return `Orquestar · ${roles} ${roles === 1 ? "rol" : "roles"}`;
  return `Anthill · ${models} ${models === 1 ? "modelo" : "modelos"}`;
}

/**
 * La tarea de «/anthill <tarea>», sin el prefijo, o `null` si el texto no es esa orden. Tras
 * `/anthill` tiene que venir un espacio, un salto de línea o el final: «/anthillx» no cuenta.
 */
export function stripAnthill(text: string): string | null {
  if (!text.startsWith(SLASH)) return null;
  const rest = text.slice(SLASH.length);
  if (rest === "") return "";
  const first = rest[0];
  if (first !== " " && first !== "\n" && first !== "\r") return null;
  return rest.trimStart();
}

// ---------------------------------------------------------------------------
// El hilo y la barra lateral (AH-14)
// ---------------------------------------------------------------------------

/** Las herramientas de Anthill, sin el prefijo de su servidor. `publish_view` es solo del narrador. */
const ANTHILL_TOOLS: ReadonlySet<string> = new Set([
  "anthill",
  "post_message",
  "read_board",
  "anthill_wait",
  "publish_view",
]);

/**
 * Cómo anteponen las CLIs el servidor `agentforge` al nombre de una herramienta: `mcp__agentforge__x`
 * (Claude Code y Codex, igual que `delegate_task`), o el nombre pelado de OpenCode y Agy.
 */
const SERVER_PREFIXES = ["mcp__agentforge__", "agentforge__", "agentforge_", "agentforge.", "agentforge:", "agentforge/"];

/** El nombre de la herramienta sin el prefijo de su servidor. */
function bareTool(name: string): string {
  const prefix = SERVER_PREFIXES.find((candidate) => name.startsWith(candidate));
  return prefix ? name.slice(prefix.length) : name;
}

/** Si la herramienta es una de las de Anthill, con el nombre como llega de cada CLI. */
export function isAnthillTool(name: string): boolean {
  return ANTHILL_TOOLS.has(bareTool(name));
}

/** Los campos de la entrada de una llamada, venga ya leída o como el JSON de la parte. */
function fieldsOf(input: unknown): Record<string, unknown> {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/** Un campo de texto con algo escrito, o `null`. */
function textOf(fields: Record<string, unknown>, key: string): string | null {
  const value = fields[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Cuántos workers añade un `add` de grupo: `tasks` (un trozo por worker) o `n` (copias). 1 si es uno solo. */
function groupSize(fields: Record<string, unknown>): number {
  const tasks = fields.tasks;
  if (Array.isArray(tasks) && tasks.length > 0) return tasks.length;
  const copies = fields.n;
  return typeof copies === "number" && Number.isInteger(copies) && copies > 0 ? copies : 1;
}

/** El `seq` que devolvió `post_message`, si el resultado lo trae. */
function postedSeq(output: string | null): number | null {
  if (output === null) return null;
  const seq = fieldsOf(output).seq;
  return typeof seq === "number" ? seq : null;
}

/**
 * Si el resultado es un error. Un resultado bueno de las herramientas de Anthill es el JSON de una
 * línea; un rechazo es una frase suelta (`tool_error`). `anthill_wait` responde siempre una frase.
 */
function isRejected(tool: string, output: string | null): boolean {
  if (output === null || tool === "anthill_wait") return false;
  return !output.trimStart().startsWith("{");
}

/** Lo que dice una llamada, sin el aviso de rechazo. */
function callLabel(tool: string, fields: Record<string, unknown>, output: string | null): string {
  switch (tool) {
    case "anthill": {
      const name = textOf(fields, "name");
      switch (fields.action) {
        case "add": {
          if (name === null) return "Añadió un worker";
          const size = groupSize(fields);
          return size > 1 ? `Añadió a @${name} (${size})` : `Añadió a @${name}`;
        }
        case "kill":
          return name === null ? "Retiró a un worker" : `Retiró a @${name}`;
        case "status":
          return "Miró el estado del enjambre";
        case "models":
          return "Miró los modelos disponibles";
        case "title": {
          const title = textOf(fields, "title");
          return title === null ? "Tituló el enjambre" : `Tituló el enjambre: ${title}`;
        }
        case "model": {
          const model = textOf(fields, "model");
          if (name === null) return "Cambió el modelo de un worker";
          return model === null ? `Cambió el modelo de @${name}` : `Cambió a @${name} a ${model}`;
        }
        case "channel": {
          const canal = textOf(fields, "channel");
          switch (fields.op) {
            case "create":
              return canal === null ? "Creó un canal" : `Creó el canal #${canal}`;
            case "subscribe":
              if (canal === null) return name === null ? "Se apuntó a un canal" : `Apuntó a @${name}`;
              return name === null ? `Se apuntó a #${canal}` : `Apuntó a @${name} a #${canal}`;
            case "unsubscribe":
              if (canal === null) return name === null ? "Salió de un canal" : `Sacó a @${name} de un canal`;
              return name === null ? `Salió de #${canal}` : `Sacó a @${name} de #${canal}`;
            case "archive":
              return canal === null ? "Archivó un canal" : `Archivó #${canal}`;
            case "list":
              return "Miró los canales";
            default:
              return "Usó Anthill";
          }
        }
        default:
          return "Usó Anthill";
      }
    }
    case "post_message": {
      const seq = postedSeq(output);
      return seq === null ? "Publica en el tablero" : `Publicó #${seq} en el tablero`;
    }
    case "read_board":
      return fields.status === true ? "Miró quién hay" : "Leyó el tablero";
    case "publish_view":
      return "Publicó el resumen";
    default:
      return "Espera en el tablero";
  }
}

/**
 * La etiqueta de una llamada de Anthill en el hilo: «Añadió a @parser», «Publicó #7 en el tablero»… Con
 * un resultado de error, la de la llamada y « (rechazado)».
 */
export function toolLabel(name: string, input: unknown, output: string | null): string {
  const tool = bareTool(name);
  const label = callLabel(tool, fieldsOf(input), output);
  return isRejected(tool, output) ? `${label} (rechazado)` : label;
}

/** Los workers de un hormiguero que no se han retirado. */
function liveWorkers(h: Hormiguero): Miembro[] {
  return h.miembros.filter((miembro) => miembro.papel === "worker" && !miembro.eliminado);
}

/** Si el enjambre tiene algún worker sin retirar: el coordinador lleva entonces el icono de Anthill. */
export function hasLiveWorkers(h: Hormiguero): boolean {
  return liveWorkers(h).length > 0;
}

/** «2 workers trabajando», «1 worker trabajando», o `null` si no trabaja ninguno. */
export function runningLine(h: Hormiguero): string | null {
  const working = liveWorkers(h).filter((miembro) => miembro.estado === "trabajando").length;
  if (working === 0) return null;
  return `${working} ${working === 1 ? "worker" : "workers"} trabajando`;
}

/** El worker o el narrador de un hormiguero cuya conversación es esa, aunque se haya retirado. */
export function workerOf(h: Hormiguero, conversacion: string): Miembro | undefined {
  return h.miembros.find(
    (miembro) =>
      (miembro.papel === "worker" || miembro.papel === "narrador") && miembro.conversacion === conversacion,
  );
}

/** «Anthill · parser» para la conversación de un worker o del narrador del hormiguero; `null` si no. */
export function workerTitle(h: Hormiguero, conversacion: string): string | null {
  const member = workerOf(h, conversacion);
  return member ? `Anthill · ${member.nombre}` : null;
}

/**
 * La fila bajo la que van «Abrir Anthill» y los workers en marcha: la última que se ve del último mensaje
 * del agente con una llamada de Anthill. `null` si ninguno la tiene.
 */
export function anthillAnchor(rows: readonly ShownRow[]): string | null {
  const last = rows.findLast((row) => row.kind === "anthill");
  if (!last || last.kind !== "anthill") return null;
  const message = last.messageId;
  const own = rows.findLast((row) => row.kind !== "worked" && row.messageId === message);
  return own ? own.key : null;
}
