// Un canal para que otras partes de la ventana pongan texto en el compositor de una conversación: la
// franja de la cola al editar un mensaje y, más adelante, los comentarios y las anotaciones del navegador.

/** Lo que se pide añadir al compositor de una conversación. */
export type ComposerInsert = { conversation: string; text: string; attachments?: string[] };

type Handler = (insert: ComposerInsert) => void;

const handlers = new Map<string, Set<Handler>>();

/** Pide al compositor de esa conversación que añada este texto (y adjuntos). */
export function insertIntoComposer(insert: ComposerInsert): void {
  const subscribed = handlers.get(insert.conversation);
  if (subscribed && subscribed.size > 0) {
    for (const handler of [...subscribed]) handler(insert);
    return;
  }
  // Sin compositor a la vista, el texto va a su borrador si los hay; los adjuntos no se guardan.
  void (async () => {
    try {
      const drafts = await import("./drafts");
      drafts.saveDraft(insert.conversation, mergeText(drafts.loadDraft(insert.conversation), insert.text));
    } catch {
      // Sin borradores: se descarta.
    }
  })();
}

/** El compositor de `conversation` se suscribe. Devuelve la función que cancela la suscripción. */
export function onComposerInsert(conversation: string, handler: (insert: ComposerInsert) => void): () => void {
  let subscribed = handlers.get(conversation);
  if (!subscribed) {
    subscribed = new Set();
    handlers.set(conversation, subscribed);
  }
  subscribed.add(handler);
  return () => {
    const current = handlers.get(conversation);
    if (!current) return;
    current.delete(handler);
    if (current.size === 0) handlers.delete(conversation);
  };
}

/** Une lo que había con lo insertado: si había texto, lo separa con una línea en blanco. */
export function mergeText(current: string, inserted: string): string {
  if (current.trim() === "") return inserted;
  return `${current.replace(/\s+$/, "")}\n\n${inserted}`;
}
