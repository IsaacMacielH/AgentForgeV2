// El ritmo de gasto de una ventana de uso: cuánto «tocaría» llevar gastado a estas alturas y si, al ritmo
// actual, se agota antes de reiniciarse. Solo con lo que informa la CLI. Puro.

import type { LimiteUso } from "./generated/LimiteUso";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Por debajo de esta fracción transcurrida, el ritmo aún no dice nada. */
const MIN_FRACTION = 0.05;

export type Pace = {
  /** Porcentaje que «tocaría» llevar gastado a estas alturas de la ventana. */
  expected: number;
  /** `ok`: va holgado. `tight`: llegará justo. `over`: se agota antes del reinicio. */
  state: "ok" | "tight" | "over";
};

/** `null` si falta algún dato, si la ventana ya se reinició o si ha pasado menos del 5 % de ella. */
export function paceOf(limite: LimiteUso, now: number): Pace | null {
  const { ventana_ms, reinicia_ms, usado_pct } = limite;
  if (ventana_ms === null || ventana_ms <= 0 || reinicia_ms === null || usado_pct === null) return null;
  const remaining = reinicia_ms - now;
  // Ya reiniciada, o falta más de lo que dura la ventana: no hay un «a estas alturas» que valga.
  if (remaining <= 0 || remaining > ventana_ms) return null;
  const fraction = (ventana_ms - remaining) / ventana_ms;
  if (fraction < MIN_FRACTION) return null;
  const projected = usado_pct / fraction;
  const state = projected > 100 ? "over" : projected > 85 ? "tight" : "ok";
  return { expected: fraction * 100, state };
}

/** «en 2 h 10 min», «en 3 d 4 h», «en menos de un minuto». `null` sin fecha de reinicio. */
export function resetsIn(limite: LimiteUso, now: number): string | null {
  if (limite.reinicia_ms === null) return null;
  const remaining = limite.reinicia_ms - now;
  if (remaining < MINUTE) return "en menos de un minuto";
  if (remaining < HOUR) return `en ${Math.floor(remaining / MINUTE)} min`;
  if (remaining < DAY) {
    const hours = Math.floor(remaining / HOUR);
    const minutes = Math.floor((remaining % HOUR) / MINUTE);
    return minutes === 0 ? `en ${hours} h` : `en ${hours} h ${minutes} min`;
  }
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  return hours === 0 ? `en ${days} d` : `en ${days} d ${hours} h`;
}

/** Una frase para el estado: «Vas holgado», «Vas justo», «A este ritmo se agota antes de reiniciarse». */
export function paceText(pace: Pace): string {
  switch (pace.state) {
    case "ok":
      return "Vas holgado";
    case "tight":
      return "Vas justo";
    case "over":
      return "A este ritmo se agota antes de reiniciarse";
  }
}
