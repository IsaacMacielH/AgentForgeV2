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

/**
 * La antigüedad de una conversación en la barra lateral, en lo mínimo que se entiende: «ahora», «3 min»,
 * «19 h», «27 d», «2 meses», «1 año». Es la columna de la derecha de cada fila (inventory.md, 4).
 */
export function age(at: number, now: number): string {
  const elapsed = Math.max(0, now - at);
  if (elapsed < MINUTE) return "ahora";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h`;
  const days = Math.floor(elapsed / DAY);
  if (days < 30) return `${days} d`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return months === 1 ? "1 mes" : `${months} meses`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? "1 año" : `${years} años`;
}

/** La fecha completa, para el `title`. */
export function exact(at: number): string {
  return new Date(at).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" });
}
