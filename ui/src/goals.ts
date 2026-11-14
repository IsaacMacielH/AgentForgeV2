// El objetivo de una conversación dicho para la interfaz: su rótulo y su tono, si se puede reanudar, cuántos
// tokens lleva de su presupuesto y cómo se lee el presupuesto que escribe el usuario. El núcleo decide; esto
// solo lo cuenta.
import type { Objetivo } from "./generated/Objetivo";
import { formatTokens } from "./usage";

/** El rótulo del estado: «En marcha», «Evaluando…», «Pausado», «Bloqueado», «Sin presupuesto», «Cumplido». `auditando` gana a «En marcha». */
export function goalLabel(objetivo: Objetivo): string {
  switch (objetivo.estado) {
    case "activo":
      return objetivo.auditando ? "Evaluando…" : "En marcha";
    case "pausado":
      return "Pausado";
    case "bloqueado":
      return "Bloqueado";
    case "sin_presupuesto":
      return "Sin presupuesto";
    case "cumplido":
      return "Cumplido";
  }
}

/** `info` en marcha y evaluando; `ok` cumplido; `warn` pausado, bloqueado y sin presupuesto. */
export function goalTone(objetivo: Objetivo): "info" | "ok" | "warn" {
  switch (objetivo.estado) {
    case "activo":
      return "info";
    case "cumplido":
      return "ok";
    case "pausado":
    case "bloqueado":
    case "sin_presupuesto":
      return "warn";
  }
}

/** Se puede reanudar: pausado, bloqueado, o sin presupuesto con tokens por debajo del tope. */
export function canResume(objetivo: Objetivo): boolean {
  switch (objetivo.estado) {
    case "pausado":
    case "bloqueado":
      return true;
    case "sin_presupuesto":
      return objetivo.presupuesto_tokens === null || objetivo.tokens_usados < objetivo.presupuesto_tokens;
    case "activo":
    case "cumplido":
      return false;
  }
}

/** «12 k de 200 k tokens» o «12 k tokens» sin tope. */
export function goalBudgetText(objetivo: Objetivo): string {
  const usados = formatTokens(objetivo.tokens_usados);
  if (objetivo.presupuesto_tokens === null) return `${usados} tokens`;
  return `${usados} de ${formatTokens(objetivo.presupuesto_tokens)} tokens`;
}

/** Un presupuesto escrito por el usuario: vacío es `null` (sin tope); un entero de 1 o más; otra cosa es un error. */
export function parseBudget(text: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < 1) {
    return { ok: false, error: "Escribe un número entero de tokens, 1 o más, o déjalo vacío para no poner tope" };
  }
  return { ok: true, value };
}
