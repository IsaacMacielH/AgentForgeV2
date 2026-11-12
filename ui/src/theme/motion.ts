// «Reducir movimiento» (motion.md, «Movimiento reducido»): lo pide Windows (prefers-reduced-motion) o el ajuste
// de Ajustes → Apariencia. Cualquiera de los dos deja `data-motion="reduce"` en <html>, y motion.css quita
// todas las animaciones y transiciones desde ese único atributo.
import { useSyncExternalStore } from "react";

/** El ajuste: seguir a Windows o reducir siempre. */
export type MotionChoice = "system" | "reduce";

const KEY = "af.movimiento";
const QUERY = "(prefers-reduced-motion: reduce)";
const listeners = new Set<() => void>();

export function parseMotion(value: string | null): MotionChoice {
  return value === "reduce" ? "reduce" : "system";
}

/** Lo que vale `data-motion`: se reduce si lo pide el ajuste o si lo pide el sistema. */
export function motionValue(choice: MotionChoice, systemReduces: boolean): "reduce" | "full" {
  return choice === "reduce" || systemReduces ? "reduce" : "full";
}

function loadMotion(): MotionChoice {
  try {
    return parseMotion(localStorage.getItem(KEY));
  } catch {
    return "system";
  }
}

let choice: MotionChoice | null = null;
let systemReduces = false;
let snapshot = { choice: "system" as MotionChoice, system: false };

function apply(root: HTMLElement = document.documentElement) {
  choice ??= loadMotion();
  root.dataset.motion = motionValue(choice, systemReduces);
  if (snapshot.choice !== choice || snapshot.system !== systemReduces) snapshot = { choice, system: systemReduces };
  for (const listener of listeners) listener();
}

/** Al arrancar: aplica el ajuste guardado y sigue los cambios del sistema. */
export function startMotion(root: HTMLElement = document.documentElement): void {
  const media = window.matchMedia(QUERY);
  systemReduces = media.matches;
  media.addEventListener("change", (event) => {
    systemReduces = event.matches;
    apply(root);
  });
  apply(root);
}

export function saveMotion(next: MotionChoice): void {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* sin almacenamiento: vale para esta sesión */
  }
  choice = next;
  apply();
}

/** El ajuste y si el sistema ya lo pide, para Ajustes. */
export function useMotion(): { choice: MotionChoice; system: boolean } {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}
