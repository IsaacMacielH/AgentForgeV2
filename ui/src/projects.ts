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
};

/** Los proyectos con carpeta, el más reciente primero. El espacio de los chats no es un proyecto. */
export function projectsOf(state: Pick<State, "espacios" | "conversations">): Project[] {
  const projects: Project[] = [];
  for (const espacio of state.espacios) {
    if (espacio.chats || !espacio.carpeta_identidad) continue;
    const lastMs = state.conversations
      .filter((info) => info.conversacion.espacio === espacio.id)
      .reduce((latest, info) => Math.max(latest, info.updated_at_ms), 0);
    projects.push({ espacio, carpeta: espacio.carpeta_identidad, lastMs });
  }
  return projects.sort(
    (a, b) => b.lastMs - a.lastMs || a.espacio.nombre.localeCompare(b.espacio.nombre),
  );
}

/** Los chats: las conversaciones del espacio de los chats que no son workers ni están archivadas, la más reciente primero. */
export function chatsOf(state: Pick<State, "espacios" | "conversations">): ConversationInfo[] {
  const space = state.espacios.find((espacio) => espacio.chats);
  if (!space) return [];
  return state.conversations
    .filter(
      (info) =>
        info.conversacion.espacio === space.id && info.conversacion.tarea === null && !info.conversacion.archivada,
    )
    .sort((a, b) => b.updated_at_ms - a.updated_at_ms);
}
