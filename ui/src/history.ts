// Atrás y adelante de la franja de herramientas (Ctrl + [ y Ctrl + ]): el historial, en memoria, de las
// conversaciones que se han mirado. Como un navegador: ir a otra desde el medio descarta lo de delante.

export type History = { readonly entries: readonly string[]; readonly index: number };

export const emptyHistory: History = { entries: [], index: -1 };

/** Lo máximo que se recuerda: más atrás no se vuelve. */
const LIMIT = 100;

/** Se miró `id`. Repetir la actual no cuenta. */
export function visit(history: History, id: string): History {
  if (history.entries[history.index] === id) return history;
  const entries = [...history.entries.slice(0, history.index + 1), id].slice(-LIMIT);
  return { entries, index: entries.length - 1 };
}

/** La conversación a la que se vuelve, saltando las que ya no existen. `null` si no hay ninguna. */
export function back(history: History, exists: (id: string) => boolean): History | null {
  for (let index = history.index - 1; index >= 0; index--) {
    const id = history.entries[index];
    if (id !== undefined && exists(id)) return { ...history, index };
  }
  return null;
}

export function forward(history: History, exists: (id: string) => boolean): History | null {
  for (let index = history.index + 1; index < history.entries.length; index++) {
    const id = history.entries[index];
    if (id !== undefined && exists(id)) return { ...history, index };
  }
  return null;
}

export function current(history: History): string | undefined {
  return history.entries[history.index];
}
