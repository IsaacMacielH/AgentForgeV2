// Anthill en la interfaz (AH-10): los modelos de worker de una conversación, su forma de trabajo y
// la orden `/anthill`. Lógica pura, sin React: la usan el compositor y su selector.
import type { FormaTrabajo } from "./generated/FormaTrabajo";
import type { ModeloWorker } from "./generated/ModeloWorker";

/** El prefijo de la orden. */
const SLASH = "/anthill";

/**
 * Un modelo de worker como texto, igual que `model_key` del núcleo (3.2 de la guía): «claude:sonnet»
 * o «claude» si no pide modelo.
 */
export function modelKey(model: ModeloWorker): string {
  return model.modelo === null ? model.agente : `${model.agente}:${model.modelo}`;
}

/** Si son el mismo modelo: la misma CLI y el mismo modelo. El esfuerzo no los distingue. */
export function sameModel(a: ModeloWorker, b: ModeloWorker): boolean {
  return modelKey(a) === modelKey(b);
}

/** Quita el modelo si está; si no, lo añade al final. */
export function toggleModel(list: ModeloWorker[], model: ModeloWorker): ModeloWorker[] {
  return list.some((candidate) => sameModel(candidate, model))
    ? list.filter((candidate) => !sameModel(candidate, model))
    : [...list, model];
}

/** Lo pone el primero: el primero marcado es el que usa un worker si no pide otro. */
export function makeDefault(list: ModeloWorker[], model: ModeloWorker): ModeloWorker[] {
  return [model, ...list.filter((candidate) => !sameModel(candidate, model))];
}

/** El texto del botón de la forma de trabajo. */
export function modeLabel(forma: FormaTrabajo, roles: number, models: number): string {
  if (forma === "directo") return "Directo";
  if (forma === "orquestar") return `Orquestar · ${roles} ${roles === 1 ? "rol" : "roles"}`;
  return `Anthill · ${models} ${models === 1 ? "modelo" : "modelos"}`;
}

/**
 * La tarea de «/anthill <tarea>», sin el prefijo, o `null` si el texto no es esa orden. Tras
 * `/anthill` tiene que venir un espacio, un salto de línea o el final: «/anthillx» no cuenta.
 */
export function stripAnthill(text: string): string | null {
  if (!text.startsWith(SLASH)) return null;
  const rest = text.slice(SLASH.length);
  if (rest === "") return "";
  const first = rest[0];
  if (first !== " " && first !== "\n" && first !== "\r") return null;
  return rest.trimStart();
}
