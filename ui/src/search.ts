// Lógica pura del buscador (Ctrl + K): modos, prefijos, coincidencias, relevancia y el índice de archivos.
// SearchPalette.tsx solo pinta: todo lo que se puede probar sin el DOM vive aquí.
import { attentionOf } from "./attention";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { DirEntry } from "./generated/DirEntry";
import type { Espacio } from "./generated/Espacio";
import type { MessageHit } from "./generated/MessageHit";
import type { PendingApproval } from "./generated/PendingApproval";
import type { Tarea } from "./generated/Tarea";
import type { Project } from "./projects";
import { applyFilters, DEFAULT_VIEW, isWorker, type SortConversations, sortConversations } from "./sidebarView";

// ---------------------------------------------------------------------------
// Modos y prefijos
// ---------------------------------------------------------------------------

export type SearchMode = "commands" | "files" | "conversations" | "projects";

export const MODES: { mode: SearchMode; label: string; placeholder: string }[] = [
  { mode: "commands", label: "Comandos", placeholder: "Buscar comandos…" },
  { mode: "files", label: "Archivos", placeholder: "Buscar archivos…" },
  { mode: "conversations", label: "Conversaciones", placeholder: "Buscar conversaciones…" },
  { mode: "projects", label: "Proyectos", placeholder: "Buscar proyectos…" },
];

export function modeInfo(mode: SearchMode) {
  return MODES.find((candidate) => candidate.mode === mode) as (typeof MODES)[number];
}

const PREFIXES: [string, SearchMode][] = [
  ["comandos:", "commands"],
  ["commands:", "commands"],
  ["archivos:", "files"],
  ["files:", "files"],
  ["conversaciones:", "conversations"],
  ["conversations:", "conversations"],
  ["proyectos:", "projects"],
  ["projects:", "projects"],
];

/**
 * Si lo escrito empieza por un prefijo de modo (`>`, `comandos:`, `archivos:`…), el modo y el resto
 * del texto sin el prefijo. Sin prefijo, `null`.
 */
export function detectPrefix(input: string): { mode: SearchMode; text: string } | null {
  const trimmed = input.trimStart();
  if (trimmed.startsWith(">")) return { mode: "commands", text: trimmed.slice(1).trimStart() };
  const lower = trimmed.toLowerCase();
  for (const [prefix, mode] of PREFIXES) {
    if (lower.startsWith(prefix)) return { mode, text: trimmed.slice(prefix.length).trimStart() };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Coincidencias sin mayúsculas ni acentos
// ---------------------------------------------------------------------------

/** Minúsculas y sin diacríticos (NFD). */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
}

/** Cierto si la posición `index` de `text` empieza una palabra. */
function wordStart(text: string, index: number): boolean {
  return index === 0 || /[^\p{L}\p{N}]/u.test(text[index - 1]);
}

/**
 * Relevancia de `query` en `text` (ambos ya normalizados): 0 empieza por, 1 empieza una palabra,
 * 2 contiene, 3 contiene todas las palabras de la consulta; `null` si no coincide.
 */
export function rank(text: string, query: string): number | null {
  if (!query) return 0;
  const at = text.indexOf(query);
  if (at === 0) return 0;
  if (at > 0) {
    for (let from = at; from >= 0; from = text.indexOf(query, from + 1)) {
      if (wordStart(text, from)) return 1;
    }
    return 2;
  }
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((word) => text.includes(word))) return 3;
  return null;
}

/** El texto troceado: lo que coincide con alguna palabra de la consulta va marcado. */
export type Segment = { text: string; match: boolean };

export function highlight(text: string, rawQuery: string): Segment[] {
  const query = normalize(rawQuery).trim();
  if (!query) return [{ text, match: false }];
  // Cada carácter se normaliza por separado para saber a qué trozo del original corresponde.
  let flat = "";
  const origin: number[] = [];
  let position = 0;
  for (const char of text) {
    const normal = normalize(char);
    for (let k = 0; k < normal.length; k++) origin.push(position);
    flat += normal;
    position += char.length;
  }
  origin.push(position);
  const marked = new Array<boolean>(text.length).fill(false);
  const needles = flat.includes(query) ? [query] : query.split(/\s+/).filter(Boolean);
  for (const needle of needles) {
    let at = flat.indexOf(needle);
    while (at >= 0) {
      const from = origin[at];
      const to = origin[Math.min(at + needle.length, origin.length - 1)];
      for (let k = from; k < to; k++) marked[k] = true;
      at = flat.indexOf(needle, at + needle.length);
    }
  }
  const segments: Segment[] = [];
  for (let k = 0; k < text.length; k++) {
    const last = segments[segments.length - 1];
    if (last && last.match === marked[k]) last.text += text[k];
    else segments.push({ text: text[k], match: marked[k] });
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Antigüedad
// ---------------------------------------------------------------------------

/** «ahora», «5 min», «3 h», «6 d», «2 sem», «4 mes», «1 a». */
export function ageLabel(now: number, then: number): string {
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return "ahora";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days} d`;
  if (days < 60) return `${Math.floor(days / 7)} sem`;
  if (days < 365) return `${Math.floor(days / 30)} mes`;
  return `${Math.floor(days / 365)} a`;
}

// ---------------------------------------------------------------------------
// Vista del buscador (se recuerda)
// ---------------------------------------------------------------------------

export type SearchView = {
  sort: SortConversations;
  filterUnread: boolean;
  filterBlocked: boolean;
  filterHideWorkers: boolean;
};

const LS_KEY = "af.buscar.vista";

export const DEFAULT_SEARCH_VIEW: SearchView = {
  sort: "activity",
  filterUnread: false,
  filterBlocked: false,
  filterHideWorkers: false,
};

export function loadSearchView(): SearchView {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { ...DEFAULT_SEARCH_VIEW };
    const parsed = JSON.parse(raw) as Partial<SearchView>;
    const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
    return {
      sort: parsed.sort === "title" || parsed.sort === "activity" ? parsed.sort : DEFAULT_SEARCH_VIEW.sort,
      filterUnread: flag(parsed.filterUnread, false),
      filterBlocked: flag(parsed.filterBlocked, false),
      filterHideWorkers: flag(parsed.filterHideWorkers, false),
    };
  } catch {
    return { ...DEFAULT_SEARCH_VIEW };
  }
}

export function saveSearchView(view: SearchView): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(view));
  } catch {
    // Sin almacenamiento: no se recuerda.
  }
}

/** Cierto si hay algún filtro puesto (el botón de filtro lo señala). */
export function hasFilters(view: SearchView): boolean {
  return view.filterUnread || view.filterBlocked || view.filterHideWorkers;
}

// ---------------------------------------------------------------------------
// Conversaciones
// ---------------------------------------------------------------------------

export type ConversationHit = {
  info: ConversationInfo;
  /** El nombre de su proyecto. */
  project: string;
  /** El hilo de un worker: el nombre de su CLI. */
  worker?: string;
  attention: ReturnType<typeof attentionOf>;
};

export function searchConversations(
  conversations: ConversationInfo[],
  espacios: Espacio[],
  approvals: PendingApproval[],
  tareas: Tarea[],
  cliName: (agent: string) => string,
  view: SearchView,
  rawQuery: string,
): ConversationHit[] {
  const query = normalize(rawQuery).trim();
  const filtered = applyFilters(conversations, approvals, tareas, { ...DEFAULT_VIEW, ...view });
  const names = new Map(espacios.map((espacio) => [espacio.id, espacio.nombre]));
  const scored: { hit: ConversationHit; score: number }[] = [];
  // Ya ordenadas como se pidió: a igualdad de relevancia, `sort` es estable y respeta ese orden.
  for (const info of sortConversations(filtered, view.sort)) {
    const project = names.get(info.conversacion.espacio) ?? "";
    const byTitle = rank(normalize(info.conversacion.titulo), query);
    const byProject = rank(normalize(project), query);
    // A igual relevancia gana el título sobre el proyecto.
    const score = Math.min(byTitle === null ? Infinity : byTitle * 2, byProject === null ? Infinity : byProject * 2 + 1);
    if (score === Infinity) continue;
    scored.push({
      score,
      hit: {
        info,
        project,
        worker: isWorker(info, tareas) ? cliName(info.conversacion.agente) : undefined,
        attention: attentionOf(info, approvals),
      },
    });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.map((entry) => entry.hit);
}

// ---------------------------------------------------------------------------
// Conversaciones por el texto de sus mensajes
// ---------------------------------------------------------------------------

/** Una conversación encontrada por el texto de un mensaje. */
export type MessageRow = { conversation: ConversationInfo; fragment: string; fromUser: boolean };

/** Cuántas filas «En los mensajes» como mucho. */
const MAX_MESSAGE_ROWS = 10;

/** Lo mínimo para preguntar al núcleo: 3 caracteres tras recortar. */
export function canSearchMessages(query: string): boolean {
  return query.trim().length >= 3;
}

/**
 * Un resultado por conversación (el primero), sin las que ya salen por título (`titleIds`), sin las
 * desconocidas, y sin las archivadas salvo que la vista las incluya. Como mucho 10.
 */
export function messageRows(
  hits: readonly MessageHit[],
  conversations: readonly ConversationInfo[],
  titleIds: ReadonlySet<string>,
  view: SearchView,
): MessageRow[] {
  const byId = new Map(conversations.map((info) => [info.conversacion.id, info]));
  // La vista del buscador no tiene «archivadas»: se completa con la de la barra lateral, como en `searchConversations`.
  const includeArchived = { ...DEFAULT_VIEW, ...view }.onlyArchived;
  const seen = new Set<string>();
  const rows: MessageRow[] = [];
  for (const hit of hits) {
    if (rows.length >= MAX_MESSAGE_ROWS) break;
    if (seen.has(hit.conversation) || titleIds.has(hit.conversation)) continue;
    const conversation = byId.get(hit.conversation);
    if (!conversation) continue;
    if (conversation.conversacion.archivada && !includeArchived) continue;
    seen.add(hit.conversation);
    rows.push({ conversation, fragment: hit.fragmento, fromUser: hit.del_usuario });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Proyectos
// ---------------------------------------------------------------------------

/** Los proyectos que coinciden por nombre o carpeta; a igualdad, el orden dado (`projectsOf`: el más reciente). */
export function searchProjects(projects: Project[], rawQuery: string): Project[] {
  const query = normalize(rawQuery).trim();
  const scored: { project: Project; score: number }[] = [];
  for (const project of projects) {
    const byName = rank(normalize(project.espacio.nombre), query);
    const byFolder = rank(normalize(project.carpeta), query);
    const score = Math.min(byName === null ? Infinity : byName * 2, byFolder === null ? Infinity : byFolder * 2 + 1);
    if (score !== Infinity) scored.push({ project, score });
  }
  return scored.sort((a, b) => a.score - b.score).map((entry) => entry.project);
}

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------

/** Los comandos cuyo nombre contiene el texto, los que empiezan por él primero. Conserva el orden dado. */
export function searchCommands<T extends { label: string }>(commands: T[], rawQuery: string): T[] {
  const query = normalize(rawQuery).trim();
  const scored: { command: T; score: number }[] = [];
  for (const command of commands) {
    const score = rank(normalize(command.label), query);
    if (score !== null) scored.push({ command, score });
  }
  return scored.sort((a, b) => a.score - b.score).map((entry) => entry.command);
}

// ---------------------------------------------------------------------------
// Archivos: índice en anchura y coincidencia difusa
// ---------------------------------------------------------------------------

export type FileEntry = {
  root: string;
  rootPath: string;
  /** Ruta relativa a la raíz, con «/». */
  path: string;
  name: string;
  /** La carpeta que lo contiene, relativa a la raíz («» en la raíz). */
  dir: string;
  /** Texto normalizado, calculado una vez. */
  key: string;
  nameKey: string;
};

export const INDEX_LIMITS = { depth: 8, files: 5000, requests: 8 };

const SKIPPED = new Set([".git", "node_modules", "target", "dist", "build", ".next", ".venv", "__pycache__"]);

/** Carpetas que no se indexan: las de dependencias y compilación, y las que empiezan por punto. */
export function skipFolder(name: string): boolean {
  return SKIPPED.has(name) || name.startsWith(".");
}

export type IndexRoot = { id: string; ruta: string };

export type ListFolder = (root: string, path: string) => Promise<{ entries: DirEntry[]; recortado: boolean } | null>;

export type IndexProgress = { files: FileEntry[]; truncated: boolean; done: boolean };

function fileEntry(root: IndexRoot, dir: string, name: string): FileEntry {
  const path = dir ? `${dir}/${name}` : name;
  return { root: root.id, rootPath: root.ruta, path, name, dir, key: normalize(path), nameKey: normalize(name) };
}

/**
 * Recorre las raíces en anchura. Como mucho `limits.requests` peticiones a la vez, hasta
 * `limits.depth` niveles y `limits.files` archivos. `onProgress` recibe la lista hasta ahora; al
 * acabar, con `done`. Si `signal` se cancela, para sin avisar más.
 */
export async function indexFiles(
  roots: IndexRoot[],
  list: ListFolder,
  signal: { cancelled: boolean },
  onProgress: (progress: IndexProgress) => void,
  limits = INDEX_LIMITS,
): Promise<void> {
  const files: FileEntry[] = [];
  let truncated = false;
  type Job = { root: IndexRoot; dir: string; depth: number };
  const queue: Job[] = roots.map((root) => ({ root, dir: "", depth: 0 }));
  let running = 0;

  const report = (done: boolean) => {
    if (!signal.cancelled) onProgress({ files: [...files], truncated, done });
  };

  await new Promise<void>((finish) => {
    const pump = () => {
      if (signal.cancelled) return finish();
      while (running < limits.requests && queue.length > 0 && files.length < limits.files) {
        const job = queue.shift() as Job;
        running += 1;
        void list(job.root.id, job.dir)
          .then((result) => {
            if (signal.cancelled) return;
            if (!result) {
              truncated = true;
              return;
            }
            if (result.recortado) truncated = true;
            for (const entry of result.entries) {
              if (entry.carpeta) {
                if (skipFolder(entry.nombre)) continue;
                const dir = job.dir ? `${job.dir}/${entry.nombre}` : entry.nombre;
                if (job.depth + 1 > limits.depth) truncated = true;
                else queue.push({ root: job.root, dir, depth: job.depth + 1 });
              } else if (files.length < limits.files) {
                files.push(fileEntry(job.root, job.dir, entry.nombre));
              } else {
                truncated = true;
              }
            }
            report(false);
          })
          .catch(() => {
            truncated = true;
          })
          .finally(() => {
            running -= 1;
            pump();
          });
      }
      if (running === 0 && (queue.length === 0 || files.length >= limits.files)) {
        if (queue.length > 0) truncated = true;
        finish();
      }
    };
    pump();
  });
  if (!signal.cancelled) onProgress({ files: [...files], truncated, done: true });
}

/** Cierto si las letras de `query` aparecen en `text` en ese orden. */
function subsequence(text: string, query: string): boolean {
  let at = 0;
  for (const char of query) {
    at = text.indexOf(char, at);
    if (at < 0) return false;
    at += 1;
  }
  return true;
}

/**
 * Relevancia de un archivo: el nombre empieza por (0), empieza una palabra (1), lo contiene (2); la ruta lo
 * contiene (3); las letras salen en orden en el nombre (4) o en la ruta (5). `null` si nada coincide.
 */
export function fileScore(file: FileEntry, query: string): number | null {
  if (!query) return 0;
  const q = query.replaceAll("\\", "/");
  const byName = rank(file.nameKey, q);
  if (byName !== null && byName <= 2) return byName;
  if (file.key.includes(q)) return 3;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((word) => file.key.includes(word))) return 3;
  const compact = q.replaceAll(" ", "");
  if (compact && subsequence(file.nameKey, compact)) return 4;
  if (compact && subsequence(file.key, compact)) return 5;
  return null;
}

/** Los archivos que coinciden, los más relevantes primero; a igualdad, los de ruta más corta. */
export function searchFiles(files: FileEntry[], rawQuery: string, limit = Infinity): FileEntry[] {
  const query = normalize(rawQuery).trim();
  const scored: { file: FileEntry; score: number }[] = [];
  for (const file of files) {
    const score = fileScore(file, query);
    if (score !== null) scored.push({ file, score });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.file.path.length - b.file.path.length ||
      a.file.path.localeCompare(b.file.path, "es"),
  );
  return scored.slice(0, limit).map((entry) => entry.file);
}
