// A qué hay que atender. Solo mira el estado: lo que decide «sin ver» está en el núcleo.
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { PendingApproval } from "./generated/PendingApproval";

export type Attention = "blocked" | "failed" | "working" | "done" | "idle" | "unknown";

/** De lo que más importa a lo que menos: al propagar hacia arriba, gana el primero. */
const ORDER: Attention[] = ["blocked", "failed", "done", "working", "unknown", "idle"];

export function attentionOf(info: ConversationInfo, approvals: PendingApproval[]): Attention {
  const id = info.conversacion.id;
  if (info.turn.state === "waiting_decision" || approvals.some((a) => a.conversation === id)) {
    return "blocked";
  }
  if (info.turn.state === "running" || info.turn.state === "queued") return "working";
  if (info.turn.state === "failed") return info.conversacion.sin_ver ? "failed" : "idle";
  if (info.turn.state === "interrupted") return "unknown";
  return info.conversacion.sin_ver ? "done" : "idle";
}

/** El punto de color de una conversación. El amarillo de aviso, solo para lo que requiere atención. */
export function dotClass(attention: Attention): string {
  switch (attention) {
    case "blocked":
      return "bg-warning";
    case "failed":
      return "bg-error";
    case "working":
      return "bg-secondary-foreground animate-pulse";
    case "done":
      return "bg-success unread-ping";
    case "unknown":
      return "border border-muted-foreground";
    case "idle":
      return "";
  }
}

/** Lo peor de un grupo: un espacio muestra lo que más necesita de sus conversaciones. */
export function rollup(list: Attention[]): Attention {
  return ORDER.find((candidate) => list.includes(candidate)) ?? "idle";
}

export type InboxItem =
  | { kind: "approval"; conversation: string; title: string; approval: PendingApproval }
  | { kind: "failed"; conversation: string; title: string; detail: string }
  | { kind: "done"; conversation: string; title: string };

/** Lo que te necesita: peticiones, de la más antigua; fallos y terminados, de lo más reciente. */
export function inboxItems(
  conversations: ConversationInfo[],
  approvals: PendingApproval[],
): InboxItem[] {
  // La petición de un worker dice que lo es: su hilo no es una conversación tuya.
  const title = (id: string) => {
    const conversation = conversations.find((info) => info.conversacion.id === id)?.conversacion;
    if (!conversation) return "Conversación";
    if (conversation.hormiga) return `Worker · ${conversation.hormiga.nombre}`;
    return conversation.tarea ? `Worker · ${conversation.titulo}` : conversation.titulo;
  };
  const items: InboxItem[] = [...approvals]
    .sort((a, b) => a.created_at_ms - b.created_at_ms)
    .map((approval) => ({
      kind: "approval",
      conversation: approval.conversation,
      title: title(approval.conversation),
      approval,
    }));
  // Lo archivado ya no pide nada.
  const recent = conversations
    .filter((info) => !info.conversacion.archivada)
    .sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  for (const info of recent) {
    const id = info.conversacion.id;
    const attention = attentionOf(info, approvals);
    if (attention === "failed" && info.turn.state === "failed") {
      items.push({
        kind: "failed",
        conversation: id,
        title: info.conversacion.titulo,
        detail: info.turn.message,
      });
    }
  }
  for (const info of recent) {
    if (attentionOf(info, approvals) === "done") {
      items.push({ kind: "done", conversation: info.conversacion.id, title: info.conversacion.titulo });
    }
  }
  return items;
}

/** Adónde lleva `Ctrl+J`: la conversación siguiente del Inbox, sin repetir, y da la vuelta. */
export function nextConversation(items: InboxItem[], selected: string | null): string | null {
  const ids = [...new Set(items.map((item) => item.conversation))];
  if (ids.length === 0) return null;
  const position = selected ? ids.indexOf(selected) : -1;
  return ids[(position + 1) % ids.length];
}
