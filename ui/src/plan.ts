// El plan del agente (fase OC-17): qué plan está vigente en la conversación y cuánto lleva hecho. Lógica pura;
// la franja que lo pinta es PlanStrip.tsx.
import type { Mensaje } from "./generated/Mensaje";
import type { PasoPlan } from "./generated/PasoPlan";

/** El plan vigente: el del último mensaje de agente de la conversación. `null` si ese mensaje no tiene plan o el plan está vacío. */
export function currentPlan(messages: readonly Mensaje[]): PasoPlan[] | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.autor.tipo !== "agente") continue;
    // Solo cuenta el último mensaje de agente: el plan de un turno anterior ya no está vigente.
    for (const parte of message.partes) {
      if (parte.tipo === "plan") return parte.pasos.length > 0 ? parte.pasos : null;
    }
    return null;
  }
  return null;
}

/** Cuántos están hechos, cuántos hay y cuál está en curso (el primero `en_curso`; si no hay, el primer `pendiente`). */
export function planProgress(pasos: readonly PasoPlan[]): { done: number; total: number; active: PasoPlan | null } {
  const done = pasos.filter((paso) => paso.estado === "hecho").length;
  const active =
    pasos.find((paso) => paso.estado === "en_curso") ?? pasos.find((paso) => paso.estado === "pendiente") ?? null;
  return { done, total: pasos.length, active };
}

/** Todos hechos. */
export function planFinished(pasos: readonly PasoPlan[]): boolean {
  return pasos.every((paso) => paso.estado === "hecho");
}
