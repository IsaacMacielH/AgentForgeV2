// El consumo de una conversación dicho corto, para la píldora del compositor y su detalle: cuánto ocupa la
// ventana de contexto, con su nivel (verde, amarillo a tres cuartos, rojo casi lleno), y los tokens y el
// coste en español, con coma decimal.
import type { UsoConversacion } from "./generated/UsoConversacion";

/** Porcentaje de la ventana ocupado, de 0 a 100, redondeado. `null` si falta alguno de los dos datos o la ventana es 0. */
export function contextPercent(uso: UsoConversacion): number | null {
  const tokens = uso.contexto_tokens;
  const ventana = uso.contexto_ventana;
  if (tokens === null || ventana === null || ventana === 0) return null;
  return Math.min(100, Math.round((tokens / ventana) * 100));
}

/** `ok` por debajo de 75, `warn` de 75 a 89, `full` desde 90. */
export function contextLevel(percent: number): "ok" | "warn" | "full" {
  if (percent >= 90) return "full";
  if (percent >= 75) return "warn";
  return "ok";
}

/** Una cantidad en su unidad: con un decimal por debajo de 10 («1,2», «1»), sin decimales desde 10 («402»). */
function scaled(value: number): string {
  if (value < 10) {
    const rounded = Math.round(value * 10) / 10;
    if (rounded < 10) return String(rounded).replace(".", ",");
  }
  return String(Math.round(value));
}

/** 950 → "950"; 1 234 → "1,2 k"; 401 974 → "402 k"; 1 000 000 → "1 M"; 1 250 000 → "1,3 M". Coma decimal. */
export function formatTokens(tokens: number): string {
  // Los millones van antes que los miles; 999 600 ya se dice en millones para no dar «1000 k».
  if (tokens >= 999_500) return `${scaled(tokens / 1_000_000)} M`;
  if (tokens >= 1_000) return `${scaled(tokens / 1_000)} k`;
  return String(Math.round(tokens));
}

/** Millonésimas de dólar a texto: 0 → "0 US$"; 4 000 → "< 0,01 US$"; 350 000 → "0,35 US$"; 12 500 000 → "12,50 US$". */
export function formatCost(microUsd: number): string {
  if (microUsd <= 0) return "0 US$";
  if (microUsd < 10_000) return "< 0,01 US$";
  return `${(Math.round(microUsd / 10_000) / 100).toFixed(2).replace(".", ",")} US$`;
}

/** Lo que se lee en la píldora: "40 %" si hay porcentaje; si no, los tokens totales con `formatTokens`. */
export function meterLabel(uso: UsoConversacion): string {
  const percent = contextPercent(uso);
  if (percent !== null) return `${percent} %`;
  return formatTokens(uso.tokens_entrada + uso.tokens_salida);
}
