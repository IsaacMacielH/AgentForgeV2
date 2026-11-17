// Los proyectos conocidos, para empezar una conversación sin volver a elegir carpeta, y los chats: las
// conversaciones sin proyecto.
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import type { State } from "./store";

/** Un proyecto: un espacio con carpeta, con lo último que hubo en él. */
export type Project = {
  espacio: Espacio;
  carpeta: string;
  /** Última actividad de sus conversaciones, en milisegundos. */
  lastMs: number;
  /** Sus worktrees, en el mismo orden que los proyectos. Un worktree no tiene worktrees. */
  worktrees: Project[];
  /** Si es un worktree, su rama al crearlo. */
  branch: string | null;
};

const byActivity = (a: Project, b: Project) =>
  b.lastMs - a.lastMs || a.espacio.nombre.localeCompare(b.espacio.nombre);

/**
 * Los proyectos con carpeta, el más reciente primero. El espacio de los chats no es un proyecto. Un worktree
 * va en `worktrees` de su principal; si el principal ya no existe, sale como un proyecto más. Un worktree
 * retirado no sale, salvo que le quede alguna conversación sin archivar.
 */
export function projectsOf(state: Pick<State, "espacios" | "conversations">): Project[] {
  const all: Project[] = [];
  for (const espacio of state.espacios) {
    if (espacio.chats || !espacio.carpeta_identidad) continue;
    const own = state.conversations.filter((info) => info.conversacion.espacio === espacio.id);
    if (espacio.worktree_de !== null && espacio.retirado && own.every((info) => info.conversacion.archivada)) continue;
    const lastMs = own.reduce((latest, info) => Math.max(latest, info.updated_at_ms), 0);
    all.push({ espacio, carpeta: espacio.carpeta_identidad, lastMs, worktrees: [], branch: espacio.rama });
  }
  const byId = new Map(all.map((project) => [project.espacio.id, project]));
  const projects: Project[] = [];
  for (const project of all) {
    const principal = project.espacio.worktree_de === null ? undefined : byId.get(project.espacio.worktree_de);
    if (principal && principal.espacio.worktree_de === null) principal.worktrees.push(project);
    else projects.push(project);
  }
  for (const project of projects) project.worktrees.sort(byActivity);
  return projects.sort(byActivity);
}

/** Los chats: las conversaciones del espacio de los chats que no son workers ni están archivadas, la más reciente primero. */
export function chatsOf(state: Pick<State, "espacios" | "conversations">): ConversationInfo[] {
  const space = state.espacios.find((espacio) => espacio.chats);
  if (!space) return [];
  return state.conversations
    .filter(
      (info) =>
        info.conversacion.espacio === space.id &&
        info.conversacion.tarea === null &&
        info.conversacion.hormiga === null &&
        !info.conversacion.archivada,
    )
    .sort((a, b) => b.updated_at_ms - a.updated_at_ms);
}
