// Menciones de archivos en el compositor: qué archivos se ofrecen tras «@» y qué texto se inserta al elegir
// uno. El índice es el mismo del modo Archivos del buscador (`indexFiles` en search.ts), guardado un rato por
// conversación para no recorrer las carpetas en cada tecla.
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Raiz } from "./generated/Raiz";
import { type FileEntry, type IndexRoot, indexFiles, type ListFolder, searchFiles } from "./search";

/** Cuánto vale un índice ya hecho. */
const INDEX_TTL_MS = 60_000;

/** Cuántos archivos ofrece el selector. */
const MAX_MENTIONS = 20;

/** Lo que se inserta al elegir un archivo. */
export function mentionText(roots: readonly Raiz[], root: string, path: string): string {
  const position = roots.findIndex((candidate) => candidate.id === root);
  const relative = path.replaceAll("\\", "/");
  // En la primera carpeta, la ruta relativa; en otra, la absoluta de Windows.
  const text =
    position <= 0
      ? relative
      : `${roots[position].ruta.replace(/\\+$/, "")}\\${relative.replaceAll("/", "\\")}`;
  return text.includes(" ") ? `@"${text}"` : `@${text}`;
}

type Cached = { promise: Promise<FileEntry[]>; at: number | null };

/** Índices por conversación y carpetas: mientras se hacen, `at` es `null`. */
const cache = new Map<string, Cached>();

/** El índice de una conversación, construido la primera vez y guardado 60 s. */
export function fileIndexFor(conversation: ConversationInfo): Promise<FileEntry[]> {
  const id = conversation.conversacion.id;
  const roots: IndexRoot[] = conversation.conversacion.raices.map((root) => ({ id: root.id, ruta: root.ruta }));
  const key = [id, ...roots.map((root) => root.ruta)].join("\n");
  const cached = cache.get(key);
  if (cached && (cached.at === null || Date.now() - cached.at < INDEX_TTL_MS)) return cached.promise;

  const list: ListFolder = async (root, path) => {
    const result = await send({ type: "list_dir", conversation: id, root, path });
    return result.type === "entries" ? { entries: result.entries, recortado: result.recortado } : null;
  };
  const entry: Cached = { at: null, promise: Promise.resolve([]) };
  entry.promise = (async () => {
    let files: FileEntry[] = [];
    await indexFiles(roots, list, { cancelled: false }, (progress) => {
      files = progress.files;
    });
    entry.at = Date.now();
    return files;
  })();
  entry.promise.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  cache.set(key, entry);
  return entry.promise;
}

/** Los 20 mejores para `query`; con `query` vacía, los 20 primeros por orden alfabético. */
export function rankMentions(index: readonly FileEntry[], query: string): FileEntry[] {
  if (!query.trim()) {
    return [...index].sort((a, b) => a.path.localeCompare(b.path, "es")).slice(0, MAX_MENTIONS);
  }
  return searchFiles([...index], query, MAX_MENTIONS);
}
