// Cuándo se escribió un mensaje, dicho corto: «ahora», «hace 3 min», «hace 2 h», «hace 5 d».

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function ago(at: number, now: number): string {
  const elapsed = Math.max(0, now - at);
  if (elapsed < MINUTE) return "ahora";
  if (elapsed < HOUR) return `hace ${Math.floor(elapsed / MINUTE)} min`;
  if (elapsed < DAY) return `hace ${Math.floor(elapsed / HOUR)} h`;
  return `hace ${Math.floor(elapsed / DAY)} d`;
}

/** La fecha completa, para el `title`. */
export function exact(at: number): string {
  return new Date(at).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" });
}
