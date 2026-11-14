// Las direcciones visitadas en el navegador, por proyecto, y los pasos del zoom. Es de esta ventana:
// `localStorage`, y todo acceso va protegido, porque sin almacenamiento no se recuerda y no falla.
import { normalize } from "./search";

/** Una dirección visitada, con su título y cuándo se visitó por última vez (ms). */
export type Visit = { url: string; title: string; at: number };

/** Lo máximo que se recuerda por proyecto. */
export const VISITS_LIMIT = 50;

/** Lo máximo que se sugiere al escribir. */
const SUGGESTIONS_LIMIT = 6;

const visitsKey = (espacio: string) => `af.navegador.visitas.${espacio}`;

function isVisit(value: unknown): value is Visit {
  if (typeof value !== "object" || value === null) return false;
  const visit = value as Record<string, unknown>;
  return typeof visit.url === "string" && typeof visit.title === "string" && typeof visit.at === "number";
}

/** Las visitas de un proyecto, de la más reciente a la más antigua. */
export function loadVisits(espacio: string): Visit[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(visitsKey(espacio)) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter(isVisit).slice(0, VISITS_LIMIT);
  } catch {
    return [];
  }
}

export function saveVisits(espacio: string, visits: readonly Visit[]): void {
  try {
    localStorage.setItem(visitsKey(espacio), JSON.stringify(visits.slice(0, VISITS_LIMIT)));
  } catch {
    // Sin almacenamiento: no se recuerda.
  }
}

/** Añade o actualiza: una dirección sale una sola vez, la más reciente primero. No guarda `about:blank`. Corta a VISITS_LIMIT. */
export function addVisit(visits: readonly Visit[], visit: Visit): Visit[] {
  if (visit.url === "about:blank") return [...visits];
  return [visit, ...visits.filter((other) => other.url !== visit.url)].slice(0, VISITS_LIMIT);
}

/** Quita una dirección. */
export function removeVisit(visits: readonly Visit[], url: string): Visit[] {
  return visits.filter((visit) => visit.url !== url);
}

/** Hasta 6 visitas cuya dirección o título contienen lo escrito, sin distinguir mayúsculas ni acentos. Con texto vacío, las 6 más recientes. */
export function suggestVisits(visits: readonly Visit[], typed: string): Visit[] {
  const wanted = normalize(typed.trim());
  const found =
    wanted === ""
      ? visits
      : visits.filter((visit) => normalize(visit.url).includes(wanted) || normalize(visit.title).includes(wanted));
  return found.slice(0, SUGGESTIONS_LIMIT);
}

const ZOOM_STEPS = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200];

/** Los pasos de zoom: 50, 67, 80, 90, 100, 110, 125, 150, 175 y 200. Devuelve el siguiente hacia arriba o hacia abajo, sin salirse. */
export function stepZoom(percent: number, direction: 1 | -1): number {
  if (direction === 1) return ZOOM_STEPS.find((step) => step > percent) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((step) => step < percent) ?? ZOOM_STEPS[0];
}
