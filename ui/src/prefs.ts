// Preferencias de la interfaz que solo son de esta ventana (Ajustes → Apariencia). Se guardan en el
// almacenamiento local, como el ancho de la barra lateral, y avisan a quien las mira.
import { useSyncExternalStore } from "react";

/** Cómo se ven los pasos de un turno terminado: plegados bajo «Trabajó…» o siempre a la vista. */
export type Steps = "folded" | "expanded";

const STEPS_KEY = "af.pasos";
const listeners = new Set<() => void>();

export function parseSteps(value: string | null): Steps {
  return value === "expanded" ? "expanded" : "folded";
}

export function loadSteps(): Steps {
  try {
    return parseSteps(localStorage.getItem(STEPS_KEY));
  } catch {
    return "folded";
  }
}

export function saveSteps(steps: Steps): void {
  try {
    localStorage.setItem(STEPS_KEY, steps);
  } catch {
    /* sin almacenamiento: vale para esta sesión */
  }
  current = steps;
  for (const listener of listeners) listener();
}

let current: Steps | null = null;

export function useSteps(): Steps {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => {
      current ??= loadSteps();
      return current;
    },
  );
}
