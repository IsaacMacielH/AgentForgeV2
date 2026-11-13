// Una conversación como archivo Markdown. Sale lo que se dijo y qué herramientas se usaron; nunca su
// entrada, su salida ni el razonamiento, que pueden llevar secretos.
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Mensaje } from "./generated/Mensaje";

const pad = (value: number) => String(value).padStart(2, "0");

const day = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Una cita de Markdown: cada línea del texto sigue dentro de ella. */
const quote = (text: string) => `> ${text.replace(/\r?\n/g, "\n> ")}`;

/** Los bloques de un mensaje, en orden. */
function blocks(message: Mensaje): string[] {
  const out: string[] = [];
  const files: string[] = [];
  for (const part of message.partes) {
    switch (part.tipo) {
      case "text": {
        const text = part.texto.replace(/\s+$/, "");
        if (text.trim()) out.push(text);
        break;
      }
      case "tool_call":
        out.push(quote(`Herramienta: ${part.titulo}`));
        break;
      case "file_change":
        out.push(quote(`Cambió: \`${part.ruta}\``));
        break;
      case "notice":
        out.push(quote(`Aviso: ${part.texto}`));
        break;
      case "error":
        out.push(quote(`Error: ${part.texto}`));
        break;
      case "adjunto":
        files.push(part.nombre);
        break;
      case "turn_result": {
        const count = part.raices.reduce((sum, root) => sum + root.archivos.length, 0);
        out.push(quote(`Archivos cambiados: ${count}`));
        break;
      }
      case "delegation":
        out.push(quote(`Delegó la tarea ${part.tarea}`));
        break;
      default:
        // thinking, approval, question, root_added y lo que venga: no se exporta.
        break;
    }
  }
  if (files.length > 0) out.push(`Adjuntos: ${files.join(", ")}`);
  return out;
}

/** El Markdown de una conversación. `agentName` traduce el id de la CLI a su nombre. */
export function conversationToMarkdown(
  info: ConversationInfo,
  messages: readonly Mensaje[],
  agentName: (id: string) => string,
): string {
  const conversation = info.conversacion;
  const now = new Date();
  const header: string[] = [];
  const root = conversation.raices[0];
  if (root) header.push(`- Carpeta: \`${root.ruta}\``);
  const model = conversation.modelo ? ` · ${conversation.modelo}` : "";
  header.push(`- Agente: ${agentName(conversation.agente)}${model}`);
  header.push(`- Exportada: ${day(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`);

  const sections: string[] = [`# ${conversation.titulo}`, header.join("\n")];
  for (const message of messages) {
    const body = blocks(message);
    if (body.length === 0) continue;
    const author = message.autor.tipo === "usuario" ? "Tú" : agentName(message.autor.proveedor);
    sections.push(`## ${author}`, ...body);
  }
  return `${sections.join("\n\n")}\n`;
}

/** `titulo-2026-11-12.md`: el título en minúsculas, sin acentos, con guiones, como mucho 60 caracteres; `conversacion` si queda vacío. */
export function exportFileName(title: string, now: Date): string {
  const slug =
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "conversacion";
  return `${slug}-${day(now)}.md`;
}
