// Los proyectos conocidos, para empezar una conversación sin volver a elegir carpeta.
import type { Espacio } from "./generated/Espacio";
import type { State } from "./store";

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
