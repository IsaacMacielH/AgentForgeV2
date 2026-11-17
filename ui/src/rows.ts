// De mensajes a filas del transcript. Cada fila se virtualiza por separado.
import { isAnthillTool } from "./anthill";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";
import type { ResultadoRaiz } from "./generated/ResultadoRaiz";
import type { TipoAdjunto } from "./generated/TipoAdjunto";

export type ToolPart = Extract<Parte, { tipo: "tool_call" }>;

/** El pie de una respuesta: cuándo llegó y su texto, para copiarlo. Va en su última fila. */
export type TurnEnd = { at: number; text: string };

export type Row = (
  | { kind: "user"; key: string; text: string; files: { name: string; kind: TipoAdjunto }[]; at: number }
  | { kind: "text"; key: string; text: string }
  | { kind: "activity"; key: string; parts: Parte[]; summary: string }
  | { kind: "denied"; key: string; tool: ToolPart }
  | { kind: "notice"; key: string; text: string }
  | { kind: "root_added"; key: string; root: string; path: string }
  | { kind: "result"; key: string; roots: ResultadoRaiz[]; outside: string[] }
  | { kind: "delegation"; key: string; task: string }
  | { kind: "anthill"; key: string; tool: ToolPart }
  | { kind: "error"; key: string; text: string }
  | { kind: "question"; key: string; text: string }
) & { end?: TurnEnd; messageId: string };

const VERBS: Record<string, string> = {
  Read: "leyó",
  Write: "escribió",
  Edit: "editó",
  NotebookEdit: "editó",
  Glob: "buscó",
  Grep: "buscó",
  Bash: "ejecutó",
  PowerShell: "ejecutó",
  WebFetch: "consultó",
  WebSearch: "consultó",
};

/** «leyó 3, editó 1»: lo que hizo el agente, sin desplegar. */
export function summarize(parts: Parte[]): string {
  const counts = new Map<string, number>();
  for (const part of parts) {
    if (part.tipo === "tool_call") {
      const verb = VERBS[part.herramienta] ?? "usó";
      counts.set(verb, (counts.get(verb) ?? 0) + 1);
    }
  }
  const pieces = [...counts].map(([verb, count]) => `${verb} ${count}`);
  return pieces.length > 0 ? pieces.join(", ") : "razonó";
}

function isActivity(part: Parte): boolean {
  if (part.tipo === "thinking" || part.tipo === "file_change") {
    return true;
  }
  // Las llamadas de Anthill no se pliegan: son lo que el coordinador le hace al enjambre y se ven siempre.
  return part.tipo === "tool_call" && part.aprobacion !== "rechazada" && !isAnthillTool(part.herramienta);
}

export function buildRows(messages: Mensaje[]): Row[] {
  const rows: Row[] = [];
  for (const message of messages) {
    if (message.autor.tipo === "usuario") {
      const text = message.partes
        .flatMap((part) => (part.tipo === "text" ? [part.texto] : []))
        .join("\n");
      const files = message.partes.flatMap((part) =>
        part.tipo === "adjunto" ? [{ name: part.nombre, kind: part.tipo_adjunto }] : [],
      );
      rows.push({ kind: "user", key: message.id, text, files, at: message.creado_ms, messageId: message.id });
      continue;
    }
    const first = rows.length;
    let activity: Parte[] = [];
    let activityStart = 0;
    const flush = () => {
      if (activity.length > 0) {
        rows.push({
          kind: "activity",
          key: `${message.id}:${activityStart}`,
          parts: activity,
          summary: summarize(activity),
          messageId: message.id,
        });
        activity = [];
      }
    };
    message.partes.forEach((part, index) => {
      // El plan del agente no es una fila: se pinta fuera del transcript. No corta la actividad.
      if (part.tipo === "plan") return;
      if (isActivity(part)) {
        if (activity.length === 0) activityStart = index;
        activity.push(part);
        return;
      }
      flush();
      const key = `${message.id}:${index}`;
      switch (part.tipo) {
        case "text":
          rows.push({ kind: "text", key, text: part.texto, messageId: message.id });
          break;
        case "tool_call":
          // Una llamada de Anthill permitida es su propia fila; una denegación se ve siempre, sin desplegar.
          rows.push(
            isAnthillTool(part.herramienta) && part.aprobacion !== "rechazada"
              ? { kind: "anthill", key, tool: part, messageId: message.id }
              : { kind: "denied", key, tool: part, messageId: message.id },
          );
          break;
        case "notice":
          rows.push({ kind: "notice", key, text: part.texto, messageId: message.id });
          break;
        case "error": {
          // La CLI suele escribir su error también como texto: se ve una vez, como error.
          const last = rows.at(-1);
          if (last?.kind === "text" && last.text.trim() === part.texto.trim()) rows.pop();
          rows.push({ kind: "error", key, text: part.texto, messageId: message.id });
          break;
        }
        case "question":
          rows.push({ kind: "question", key, text: part.texto, messageId: message.id });
          break;
        case "root_added":
          rows.push({ kind: "root_added", key, root: part.raiz, path: part.ruta, messageId: message.id });
          break;
        case "turn_result":
          rows.push({ kind: "result", key, roots: part.raices, outside: part.fuera, messageId: message.id });
          break;
        // Una tarea delegada se ve siempre: su estado y su resultado cambian con ella.
        case "delegation":
          rows.push({ kind: "delegation", key, task: part.tarea, messageId: message.id });
          break;
        case "approval":
          // Mientras está pendiente, la pregunta es la tarjeta.
          if (part.estado === "permitida") {
            rows.push({ kind: "notice", key, text: `Permitido: ${part.texto}`, messageId: message.id });
          } else if (part.estado === "rechazada") {
            rows.push({ kind: "notice", key, text: `Rechazado: ${part.texto}`, messageId: message.id });
          }
          break;
      }
    });
    flush();
    const last = rows.at(-1);
    if (last && rows.length > first) {
      const text = message.partes.flatMap((part) => (part.tipo === "text" ? [part.texto] : [])).join("\n\n");
      last.end = { at: message.creado_ms, text };
    }
  }
  return rows;
}

const SHELLS = new Set(["Bash", "PowerShell", "shell", "exec_command", "local_shell"]);
const INPUT_FIELDS = ["command", "cmd", "file_path", "path", "pattern", "url", "query"];

/** Lo que más dice de una llamada, para la cabecera de su salida: el comando, con `$`, o la ruta. */
export function toolInput(tool: ToolPart): string {
  let input: unknown;
  try {
    input = JSON.parse(tool.entrada);
  } catch {
    return "";
  }
  if (typeof input !== "object" || input === null) return "";
  const fields = input as Record<string, unknown>;
  for (const field of INPUT_FIELDS) {
    const value = fields[field];
    const text = Array.isArray(value) ? value.join(" ") : value;
    if (typeof text === "string" && text.trim()) {
      const shell = SHELLS.has(tool.herramienta) || field === "command" || field === "cmd";
      return shell ? `$ ${text.trim()}` : text.trim();
    }
  }
  return "";
}

/** De dónde salió una conversación bifurcada, si lo es. */
export function forkOrigin(
  info: ConversationInfo,
  all: readonly ConversationInfo[],
): { id: string; title: string } | { missing: true } | null {
  const fork = info.conversacion.bifurcada_de;
  if (!fork) return null;
  const original = all.find((candidate) => candidate.conversacion.id === fork.conversacion);
  if (original) {
    return { id: fork.conversacion, title: original.conversacion.titulo };
  }
  return { missing: true };
}
