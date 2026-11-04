// Proyectos y conversaciones en blanco, para empezar una conversación sin volver a elegir carpeta.
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import type { State } from "./store";

/** El título con el que el núcleo crea una conversación, hasta que llega el primer mensaje. */
export const BLANK_TITLE = "Nueva conversación";

/** Un proyecto: un espacio con carpeta, con lo último que hubo en él. */
export type Project = {
  espacio: Espacio;
  carpeta: string;
  /** Última actividad de sus conversaciones, en milisegundos. */
  lastMs: number;
};

/** Los proyectos con carpeta, el más reciente primero. */
export function projectsOf(state: Pick<State, "espacios" | "conversations">): Project[] {
  const projects: Project[] = [];
  for (const espacio of state.espacios) {
    if (!espacio.carpeta_identidad) continue;
    const lastMs = state.conversations
      .filter((info) => info.conversacion.espacio === espacio.id)
      .reduce((latest, info) => Math.max(latest, info.updated_at_ms), 0);
    projects.push({ espacio, carpeta: espacio.carpeta_identidad, lastMs });
  }
  return projects.sort(
    (a, b) => b.lastMs - a.lastMs || a.espacio.nombre.localeCompare(b.espacio.nombre),
  );
}

/**
 * Una conversación de ese proyecto que aún no tiene ningún mensaje.
 *
 * Abrirla en vez de crear otra evita llenar la barra lateral de conversaciones vacías cada vez que se
 * pulsa «+». Los hilos de los workers no cuentan: los escribe su orquestador.
 */
export function blankConversation(
  state: Pick<State, "conversations">,
  espacio: string,
): ConversationInfo | undefined {
  return state.conversations.find(
    (info) =>
      info.conversacion.espacio === espacio &&
      info.conversacion.titulo === BLANK_TITLE &&
      !info.conversacion.tarea &&
      info.turn.state === "idle",
  );
}
