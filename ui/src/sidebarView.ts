// Lógica pura de agrupación, ordenación, filtrado y persistencia de la vista de la barra lateral.
// Sidebar.tsx solo pinta: todo lo que se puede probar sin el DOM vive aquí.
import { type Attention, attentionOf } from "./attention";
import type { CarpetaConversaciones } from "./generated/CarpetaConversaciones";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { PendingApproval } from "./generated/PendingApproval";
import type { Tarea } from "./generated/Tarea";
import { groupOf } from "./multirun";
import type { Project } from "./projects";

// ---------------------------------------------------------------------------
// Tipos de la vista
// ---------------------------------------------------------------------------

export type GroupBy = "project" | "status" | "none";
export type SortConversations = "activity" | "title";
export type SortProjects = "name" | "activity";

export type SidebarView = {
  groupBy: GroupBy;
  sortConversations: SortConversations;
  sortProjects: SortProjects;
  filterUnread: boolean;
  filterBlocked: boolean;
  filterHideWorkers: boolean;
  showProject: boolean;
  /** Solo las archivadas, en vez de las demás. */
  onlyArchived: boolean;
  /** Mostrar la sección En curso arriba de la barra lateral. */
  showInWork: boolean;
};

const LS_KEY = "af.sidebar.vista";

export const DEFAULT_VIEW: SidebarView = {
  groupBy: "project",
  sortConversations: "activity",
  sortProjects: "name",
  filterUnread: false,
  filterBlocked: false,
  filterHideWorkers: false,
  showProject: true,
  onlyArchived: false,
  showInWork: true,
};

// ---------------------------------------------------------------------------
// Persistencia
// ---------------------------------------------------------------------------

export function loadView(): SidebarView {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { ...DEFAULT_VIEW };
    const parsed = JSON.parse(raw) as Partial<SidebarView>;
    return {
      groupBy: isGroupBy(parsed.groupBy) ? parsed.groupBy : DEFAULT_VIEW.groupBy,
      sortConversations: isSortConversations(parsed.sortConversations)
        ? parsed.sortConversations
        : DEFAULT_VIEW.sortConversations,
      sortProjects: isSortProjects(parsed.sortProjects)
        ? parsed.sortProjects
        : DEFAULT_VIEW.sortProjects,
      filterUnread: typeof parsed.filterUnread === "boolean" ? parsed.filterUnread : DEFAULT_VIEW.filterUnread,
      filterBlocked: typeof parsed.filterBlocked === "boolean" ? parsed.filterBlocked : DEFAULT_VIEW.filterBlocked,
      filterHideWorkers:
        typeof parsed.filterHideWorkers === "boolean"
          ? parsed.filterHideWorkers
          : DEFAULT_VIEW.filterHideWorkers,
      showProject: typeof parsed.showProject === "boolean" ? parsed.showProject : DEFAULT_VIEW.showProject,
      onlyArchived: typeof parsed.onlyArchived === "boolean" ? parsed.onlyArchived : DEFAULT_VIEW.onlyArchived,
      showInWork: typeof parsed.showInWork === "boolean" ? parsed.showInWork : DEFAULT_VIEW.showInWork,
    };
  } catch {
    return { ...DEFAULT_VIEW };
  }
}

export function saveView(view: SidebarView): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(view));
  } catch {
    // localStorage puede no estar disponible en algunos entornos de test
  }
}

function isGroupBy(v: unknown): v is GroupBy {
  return v === "project" || v === "status" || v === "none";
}
function isSortConversations(v: unknown): v is SortConversations {
  return v === "activity" || v === "title";
}
function isSortProjects(v: unknown): v is SortProjects {
  return v === "name" || v === "activity";
}

// ---------------------------------------------------------------------------
// Helpers de worker y conversaciones en curso
// ---------------------------------------------------------------------------

/**
 * Devuelve el id de la conversación que lleva a un worker, si lo es: el orquestador de su tarea o, en un
 * hormiguero, su coordinador (el hormiguero tiene el id de esa conversación).
 */
export function orchestratorIdOf(info: ConversationInfo, tareas: Tarea[]): string | undefined {
  return tareas.find((t) => t.id === info.conversacion.tarea)?.orquestador ?? info.conversacion.hormiga?.hormiguero;
}

/** Cierto si la conversación es el hilo de un worker. */
export function isWorker(info: ConversationInfo, tareas: Tarea[]): boolean {
  return orchestratorIdOf(info, tareas) !== undefined;
}

/**
 * Las conversaciones que tienen `en_curso`, no son workers, revisiones ni carriles de un multi-run ni están archivadas, de la más reciente a
 * la más antigua.
 */
export function inWorkOf(conversations: readonly ConversationInfo[]): ConversationInfo[] {
  return conversations
    .filter(
      (info) =>
        info.conversacion.en_curso &&
        info.conversacion.tarea === null &&
        info.conversacion.hormiga === null &&
        info.conversacion.grupo === null &&
        info.conversacion.revisa_a === null &&
        !info.conversacion.archivada,
    )
    .sort(
      (a, b) =>
        Number(b.conversacion.fijada) - Number(a.conversacion.fijada) ||
        b.updated_at_ms - a.updated_at_ms,
    );
}

// ---------------------------------------------------------------------------
// Filtrado
// ---------------------------------------------------------------------------

export function applyFilters(
  conversations: ConversationInfo[],
  approvals: PendingApproval[],
  tareas: Tarea[],
  view: SidebarView,
): ConversationInfo[] {
  return conversations.filter((info) => {
    const attention = attentionOf(info, approvals);
    // Las archivadas salen solas en su vista y en ninguna otra.
    if (view.onlyArchived !== info.conversacion.archivada) return false;
    if (view.filterUnread && !info.conversacion.sin_ver) return false;
    if (view.filterBlocked && attention !== "blocked") return false;
    if (view.filterHideWorkers && isWorker(info, tareas)) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Ordenación de conversaciones
// ---------------------------------------------------------------------------

export function sortConversations(
  conversations: ConversationInfo[],
  sort: SortConversations,
): ConversationInfo[] {
  const copy = [...conversations];
  const byOrder =
    sort === "activity"
      ? (a: ConversationInfo, b: ConversationInfo) => b.updated_at_ms - a.updated_at_ms
      : (a: ConversationInfo, b: ConversationInfo) =>
          a.conversacion.titulo.localeCompare(b.conversacion.titulo, "es");
  // Las fijadas van arriba, y entre ellas manda el orden elegido.
  copy.sort(
    (a, b) => Number(b.conversacion.fijada) - Number(a.conversacion.fijada) || byOrder(a, b),
  );
  return copy;
}

// ---------------------------------------------------------------------------
// Agrupación por proyecto
// ---------------------------------------------------------------------------

export type ProjectGroup = {
  kind: "project";
  espacio: Espacio;
  conversations: ConversationInfo[];
  /** Sus worktrees con alguna conversación a la vista, en el orden de los proyectos. Un worktree no tiene. */
  worktrees: ProjectGroup[];
};

/** Ordena los grupos de proyecto por nombre o por su conversación más reciente, worktrees incluidos. */
function sortGroups(groups: ProjectGroup[], sortProjects: SortProjects): void {
  if (sortProjects === "name") {
    groups.sort((a, b) => a.espacio.nombre.localeCompare(b.espacio.nombre, "es"));
  } else {
    // Última actividad: el proyecto con la conversación más reciente arriba
    const latestOf = (g: ProjectGroup): number =>
      Math.max(
        g.conversations.reduce((max, c) => Math.max(max, c.updated_at_ms), 0),
        ...g.worktrees.map(latestOf),
      );
    groups.sort((a, b) => latestOf(b) - latestOf(a));
  }
}

/**
 * Ordena proyectos y construye grupos por proyecto. Un worktree va dentro del grupo de su principal; si el
 * principal ya no existe, es un proyecto más. Con `showInWork`, una conversación en curso no sale bajo su
 * proyecto.
 */
export function groupByProject(
  conversations: ConversationInfo[],
  espacios: Espacio[],
  sortProjects: SortProjects,
  sortConvs: SortConversations,
  showInWork: boolean = false,
): ProjectGroup[] {
  const known = new Set(espacios.map((espacio) => espacio.id));
  const nested = (espacio: Espacio) => espacio.worktree_de !== null && known.has(espacio.worktree_de);
  const allOwn = (espacio: Espacio) => conversations.filter((c) => c.conversacion.espacio === espacio.id);
  const own = (espacio: Espacio) =>
    allOwn(espacio).filter(
      (c) =>
        !showInWork ||
        !c.conversacion.en_curso ||
        c.conversacion.tarea !== null ||
        c.conversacion.hormiga !== null ||
        c.conversacion.grupo !== null ||
        c.conversacion.revisa_a !== null ||
        c.conversacion.archivada,
    );
  // Recopilar espacios que tienen conversaciones visibles, o algún worktree con ellas
  const groups: ProjectGroup[] = [];
  for (const espacio of espacios) {
    if (nested(espacio)) continue;
    const worktrees: ProjectGroup[] = [];
    for (const worktree of espacios) {
      if (worktree.worktree_de !== espacio.id) continue;
      const convs = own(worktree);
      if (allOwn(worktree).length === 0) continue;
      worktrees.push({
        kind: "project",
        espacio: worktree,
        conversations: sortConversations(convs, sortConvs),
        worktrees: [],
      });
    }
    const convs = own(espacio);
    if (allOwn(espacio).length === 0 && worktrees.length === 0) continue;
    sortGroups(worktrees, sortProjects);
    groups.push({ kind: "project", espacio, conversations: sortConversations(convs, sortConvs), worktrees });
  }
  sortGroups(groups, sortProjects);
  return groups;
}

/**
 * Agrupa las conversaciones de un proyecto por sus carpetas, en orden alfabético por nombre de carpeta.
 */
export function foldersOf(
  project: Project | { espacio: Espacio },
  conversations: readonly ConversationInfo[],
): { folder: CarpetaConversaciones; conversations: ConversationInfo[] }[] {
  const folders = project.espacio.carpetas ?? [];
  const sorted = [...folders].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return sorted.map((folder) => ({
    folder,
    conversations: conversations.filter((c) => c.conversacion.carpeta === folder.id),
  }));
}

/** Si el proyecto es un repositorio Git, según las carpetas de sus conversaciones. */
export function hasGit(espacio: Espacio, conversations: readonly ConversationInfo[]): boolean {
  return conversations.some(
    (info) => info.conversacion.espacio === espacio.id && info.conversacion.raices.some((raiz) => raiz.es_git),
  );
}

/**
 * Las conversaciones visibles que pertenecen a un espacio (proyecto o worktree), sin excluir
 * las que se muestran en «En curso». Sirve para calcular el punto de estado del espacio.
 */
export function visibleOfEspacio(
  conversations: readonly ConversationInfo[],
  espacio: Espacio | string,
): ConversationInfo[] {
  const id = typeof espacio === "string" ? espacio : espacio.id;
  return conversations.filter((c) => c.conversacion.espacio === id);
}

// ---------------------------------------------------------------------------
// Agrupación por estado (Attention)
// ---------------------------------------------------------------------------

/** El orden en que aparecen las secciones de estado. */
const STATUS_ORDER: Attention[] = ["blocked", "working", "failed", "done", "unknown", "idle"];

export type StatusGroup = {
  kind: "status";
  attention: Attention;
  label: string;
  conversations: ConversationInfo[];
};

export const ATTENTION_LABEL: Record<Attention, string> = {
  blocked: "Te necesita",
  failed: "Falló",
  working: "Trabajando",
  done: "Terminó, sin ver",
  unknown: "Estado desconocido",
  idle: "En reposo",
};

export function groupByStatus(
  conversations: ConversationInfo[],
  approvals: PendingApproval[],
  sortConvs: SortConversations,
): StatusGroup[] {
  const groups: StatusGroup[] = [];
  for (const attention of STATUS_ORDER) {
    const convs = conversations.filter((c) => attentionOf(c, approvals) === attention);
    if (convs.length === 0) continue;
    groups.push({
      kind: "status",
      attention,
      label: ATTENTION_LABEL[attention],
      conversations: sortConversations(convs, sortConvs),
    });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Nombre del espacio de una conversación
// ---------------------------------------------------------------------------

export function espacioName(info: ConversationInfo, espacios: Espacio[]): string {
  return espacios.find((e) => e.id === info.conversacion.espacio)?.nombre ?? "";
}

// ---------------------------------------------------------------------------
// Helpers para workers dentro del árbol de proyecto
// ---------------------------------------------------------------------------

/**
 * Dentro de un grupo de proyecto, construye el árbol orquestador→workers.
 * Devuelve las conversaciones «top» (no son workers de nadie en este grupo)
 * y una función para obtener los workers de cada una.
 *
 * Con `showInWork`, un coordinador en curso sale en la sección «En curso» y no en su grupo: sus workers de
 * hormiguero no quedan sueltos en el grupo, sino que `hormigasOf` los da para ponerlos bajo él, allí.
 */
export function buildProjectTree(
  conversations: ConversationInfo[],
  tareas: Tarea[],
  allVisible?: readonly ConversationInfo[],
  showInWork: boolean = false,
): {
  top: ConversationInfo[];
  workersOf: (id: string) => ConversationInfo[];
  hormigasOf: (id: string) => ConversationInfo[];
  reviewsOf: (id: string) => ConversationInfo[];
} {
  const pool = allVisible ?? conversations;
  const known = new Set(conversations.map((c) => c.conversacion.id));
  const poolIds = new Set(pool.map((c) => c.conversacion.id));
  const inWorkIds = new Set(showInWork ? inWorkOf(pool).map((c) => c.conversacion.id) : []);
  const top = conversations.filter((c) => {
    const orch = orchestratorIdOf(c, tareas);
    if (orch && known.has(orch)) return false;
    const queen = c.conversacion.hormiga?.hormiguero;
    if (queen && inWorkIds.has(queen)) return false;
    const rev = c.conversacion.revisa_a;
    if (rev && poolIds.has(rev)) return false;
    return true;
  });
  const workersOf = (id: string) =>
    conversations.filter((c) => orchestratorIdOf(c, tareas) === id);
  const hormigasOf = (id: string) => pool.filter((c) => c.conversacion.hormiga?.hormiguero === id);
  const reviewsOf = (id: string) =>
    pool.filter((c) => c.conversacion.revisa_a === id);
  return { top, workersOf, hormigasOf, reviewsOf };
}

// ---------------------------------------------------------------------------
// Multi-runs: los carriles van bajo la fila de su grupo
// ---------------------------------------------------------------------------

/** Una fila de la lista: una conversación suelta, o un multi-run con los carriles que se ven. */
export type ListEntry =
  | { kind: "conversation"; info: ConversationInfo }
  | { kind: "multirun"; group: GrupoParalelo; lanes: ConversationInfo[] };

/**
 * Las filas de una lista ya ordenada. Los carriles de un multi-run no salen sueltos: su grupo ocupa la
 * posición de su carril más reciente y lleva debajo los que se ven, en el orden en que se pidieron. Sin
 * grupos, es la misma lista.
 */
export function withMultiRuns(
  conversations: readonly ConversationInfo[],
  groups: readonly GrupoParalelo[],
): ListEntry[] {
  // El carril más reciente de cada grupo que tiene alguno en la lista.
  const newest = new Map<string, ConversationInfo>();
  for (const info of conversations) {
    const group = groupOf(groups, info.conversacion.id);
    if (!group) continue;
    const known = newest.get(group.id);
    if (!known || info.updated_at_ms > known.updated_at_ms) newest.set(group.id, info);
  }
  const entries: ListEntry[] = [];
  for (const info of conversations) {
    const group = groupOf(groups, info.conversacion.id);
    if (!group) {
      entries.push({ kind: "conversation", info });
      continue;
    }
    if (newest.get(group.id) !== info) continue;
    const lanes = group.carriles.flatMap((lane) => {
      const shown = conversations.find((candidate) => candidate.conversacion.id === lane.conversacion);
      return shown ? [shown] : [];
    });
    entries.push({ kind: "multirun", group, lanes });
  }
  return entries;
}
