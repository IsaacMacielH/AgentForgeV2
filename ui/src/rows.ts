// De mensajes a filas del transcript. Cada fila se virtualiza por separado.
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";
import type { ResultadoRaiz } from "./generated/ResultadoRaiz";
import type { TipoAdjunto } from "./generated/TipoAdjunto";

export type ToolPart = Extract<Parte, { tipo: "tool_call" }>;

export type Row =
  | { kind: "user"; key: string; text: string; files: { name: string; kind: TipoAdjunto }[] }
  | { kind: "text"; key: string; text: string }
  | { kind: "activity"; key: string; parts: Parte[]; summary: string }
  | { kind: "denied"; key: string; tool: ToolPart }
  | { kind: "notice"; key: string; text: string }
  | { kind: "root_added"; key: string; root: string; path: string }
  | { kind: "result"; key: string; roots: ResultadoRaiz[]; outside: string[] }
  | { kind: "delegation"; key: string; task: string }
  | { kind: "error"; key: string; text: string }
  | { kind: "question"; key: string; text: string };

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
  return part.tipo === "tool_call" && part.aprobacion !== "rechazada";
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
      rows.push({ kind: "user", key: message.id, text, files });
      continue;
    }
    let activity: Parte[] = [];
    let activityStart = 0;
    const flush = () => {
      if (activity.length > 0) {
        rows.push({
          kind: "activity",
          key: `${message.id}:${activityStart}`,
          parts: activity,
          summary: summarize(activity),
        });
        activity = [];
      }
    };
    message.partes.forEach((part, index) => {
      if (isActivity(part)) {
        if (activity.length === 0) activityStart = index;
        activity.push(part);
        return;
      }
      flush();
      const key = `${message.id}:${index}`;
      switch (part.tipo) {
        case "text":
          rows.push({ kind: "text", key, text: part.texto });
          break;
        case "tool_call":
          // Una denegación se ve siempre, sin desplegar.
          rows.push({ kind: "denied", key, tool: part });
          break;
        case "notice":
          rows.push({ kind: "notice", key, text: part.texto });
          break;
        case "error": {
          // La CLI suele escribir su error también como texto: se ve una vez, como error.
          const last = rows.at(-1);
          if (last?.kind === "text" && last.text.trim() === part.texto.trim()) rows.pop();
          rows.push({ kind: "error", key, text: part.texto });
          break;
        }
        case "question":
          rows.push({ kind: "question", key, text: part.texto });
          break;
        case "root_added":
          rows.push({ kind: "root_added", key, root: part.raiz, path: part.ruta });
          break;
        case "turn_result":
          rows.push({ kind: "result", key, roots: part.raices, outside: part.fuera });
          break;
        // Una tarea delegada se ve siempre: su estado y su resultado cambian con ella.
        case "delegation":
          rows.push({ kind: "delegation", key, task: part.tarea });
          break;
        case "approval":
          // Mientras está pendiente, la pregunta es la tarjeta.
          if (part.estado === "permitida") {
            rows.push({ kind: "notice", key, text: `Permitido: ${part.texto}` });
          } else if (part.estado === "rechazada") {
            rows.push({ kind: "notice", key, text: `Rechazado: ${part.texto}` });
          }
          break;
      }
    });
    flush();
  }
  return rows;
}
