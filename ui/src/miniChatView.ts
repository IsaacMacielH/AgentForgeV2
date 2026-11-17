import type { ConversationInfo } from "./generated/ConversationInfo";

export const MINI_CONVERSATION_KEY = "af.mini.conversacion";
export const MINI_SHORTCUT_KEY = "af.mini.atajo";

/**
 * Filtra las 10 conversaciones más recientes que no estén archivadas ni sean workers ni carriles.
 */
export function recentMiniConversations(conversations: ConversationInfo[]): ConversationInfo[] {
  return conversations
    .filter(
      (c) =>
        !c.conversacion.archivada &&
        c.conversacion.tarea === null &&
        c.conversacion.hormiga === null &&
        (c.conversacion.grupo === null || c.conversacion.grupo === undefined),
    )
    .sort((a, b) => b.updated_at_ms - a.updated_at_ms)
    .slice(0, 10);
}

/**
 * Elige la conversación que mostrar en el mini chat.
 * Si la recordada existe entre las candidatas, la usa; si no, la primera (la más reciente).
 */
export function pickMiniConversation(
  candidates: ConversationInfo[],
  rememberedId: string | null,
): string | null {
  if (candidates.length === 0) return null;
  if (rememberedId && candidates.some((c) => c.conversacion.id === rememberedId)) {
    return rememberedId;
  }
  return candidates[0].conversacion.id;
}
