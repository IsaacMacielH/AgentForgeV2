// Los borradores y el historial del compositor: lo que se escribe sin enviar se recuerda por
// conversación, y los mensajes ya enviados se recuperan con ↑ y ↓. Es de esta ventana:
// `localStorage`, y todo acceso va protegido, porque sin almacenamiento no se recuerda y no falla.

/** Lo máximo que se recuerda de mensajes enviados. */
export const HISTORY_LIMIT = 100;

const HISTORY_KEY = "af.historial";

const draftKey = (conversation: string) => `af.borrador.${conversation}`;

/** El borrador guardado de una conversación; "" si no hay. */
export function loadDraft(conversation: string): string {
  try {
    return localStorage.getItem(draftKey(conversation)) ?? "";
  } catch {
    return "";
  }
}

/** Guarda el borrador; con texto vacío o solo espacios, lo borra. */
export function saveDraft(conversation: string, text: string): void {
  try {
    if (text.trim() === "") localStorage.removeItem(draftKey(conversation));
    else localStorage.setItem(draftKey(conversation), text);
  } catch {
    // Sin almacenamiento: no se recuerda.
  }
}

/** Los mensajes enviados desde esta ventana, del más antiguo al más reciente. */
export type SentHistory = readonly string[];

export function loadHistory(): SentHistory {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    if (!Array.isArray(saved)) return [];
    const messages = saved.filter((entry): entry is string => typeof entry === "string");
    return messages.slice(-HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export function saveHistory(history: SentHistory): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-HISTORY_LIMIT)));
  } catch {
    // Sin almacenamiento: no se recuerda.
  }
}

/** Añade un mensaje enviado. No añade vacíos ni repite el último. Corta a HISTORY_LIMIT quitando los más antiguos. */
export function pushSent(history: SentHistory, text: string): SentHistory {
  if (text.trim() === "") return history;
  if (history[history.length - 1] === text) return history;
  return [...history, text].slice(-HISTORY_LIMIT);
}

/** Por dónde va el recorrido con las flechas. `index === null`: no se está recorriendo. */
export type Recall = { index: number | null; stash: string };
export const noRecall: Recall = { index: null, stash: "" };

/** Un paso hacia mensajes más antiguos. `null` si no hay más. Al empezar guarda en `stash` lo que había escrito. */
export function recallOlder(
  history: SentHistory,
  recall: Recall,
  current: string,
): { recall: Recall; text: string } | null {
  if (history.length === 0) return null;
  const index = recall.index === null ? history.length - 1 : recall.index - 1;
  if (index < 0) return null;
  return {
    recall: { index, stash: recall.index === null ? current : recall.stash },
    text: history[index],
  };
}

/** Un paso hacia los más recientes. Al pasar del último, vuelve a `stash` y deja `index` en `null`. `null` si no se estaba recorriendo. */
export function recallNewer(history: SentHistory, recall: Recall): { recall: Recall; text: string } | null {
  if (recall.index === null) return null;
  if (recall.index >= history.length - 1) return { recall: noRecall, text: recall.stash };
  const index = recall.index + 1;
  return { recall: { index, stash: recall.stash }, text: history[index] };
}

/** La flecha arriba puede recorrer: sin selección y con el cursor en la primera línea. */
export function caretOnFirstLine(value: string, selectionStart: number, selectionEnd: number): boolean {
  return selectionStart === selectionEnd && !value.slice(0, selectionStart).includes("\n");
}

/** La flecha abajo puede recorrer: sin selección y con el cursor en la última línea. */
export function caretOnLastLine(value: string, selectionStart: number, selectionEnd: number): boolean {
  return selectionStart === selectionEnd && !value.slice(selectionStart).includes("\n");
}
