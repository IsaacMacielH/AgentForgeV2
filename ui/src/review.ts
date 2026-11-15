import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Revision } from "./generated/Revision";

/** Quién sale elegido para revisar: la primera CLI disponible que **no** sea la de la conversación; si no hay otra, la misma. */
export function defaultReviewer(providers: readonly ProviderInfo[], current: string): string | null {
  const disponibles = providers.filter((p) => p.estado === "disponible");
  const otra = disponibles.find((p) => p.id !== current);
  if (otra) return otra.id;
  const misma = disponibles.find((p) => p.id === current);
  if (misma) return misma.id;
  return null;
}

/** El rótulo de la franja: «Revisión en curso…», «Revisión lista», «Revisión enviada al agente», «La revisión falló». */
export function reviewLabel(revision: Revision): string {
  if (revision.enviada) return "Revisión enviada al agente";
  switch (revision.estado) {
    case "en_curso":
      return "Revisión en curso…";
    case "lista":
      return "Revisión lista";
    case "fallida":
      return "La revisión falló";
  }
}

/** Las dos primeras líneas no vacías del veredicto, hasta 200 caracteres. */
export function reviewPreview(text: string | null): string {
  if (!text) return "";
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 2);
  const combined = lines.join("\n");
  return combined.slice(0, 200);
}
