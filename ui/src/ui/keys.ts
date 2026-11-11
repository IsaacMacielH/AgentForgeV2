// Teclado de las listas (menús, pestañas, grupos segmentados): a qué fila va cada tecla, saltando las
// deshabilitadas, y la búsqueda al escribir. Sin DOM: lo usan los componentes y lo prueba Vitest.

export type Orientation = "vertical" | "horizontal";

/**
 * La fila a la que lleva `key` desde `current` (−1: ninguna). Las flechas dan la vuelta; Inicio y Fin van a
 * la primera y la última que se pueden usar. `null` si la tecla no mueve nada.
 */
export function moveIndex(
  disabled: readonly boolean[],
  current: number,
  key: string,
  orientation: Orientation = "vertical",
): number | null {
  const count = disabled.length;
  if (count === 0 || disabled.every(Boolean)) return null;
  const next = orientation === "vertical" ? "ArrowDown" : "ArrowRight";
  const previous = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
  const step = (from: number, delta: 1 | -1) => {
    let index = from;
    for (let tries = 0; tries < count; tries++) {
      index = (index + delta + count) % count;
      if (!disabled[index]) return index;
    }
    return null;
  };
  switch (key) {
    case next:
      return step(current < 0 ? -1 : current, 1);
    case previous:
      return step(current < 0 ? 0 : current, -1);
    case "Home":
      return step(-1, 1);
    case "End":
      return step(0, -1);
    default:
      return null;
  }
}

/** Lo escrito se acumula este tiempo: «pr» busca lo que empieza por «pr». */
export const TYPEAHEAD_MS = 600;

/** Sin acentos ni mayúsculas: «Árbol» se encuentra escribiendo «arb». */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");
}

/**
 * La fila que empieza por lo escrito, buscando desde la siguiente a `current`. Repetir la misma letra va
 * pasando por las que empiezan por ella.
 */
export function typeahead(
  labels: readonly string[],
  disabled: readonly boolean[],
  current: number,
  typed: string,
): number | null {
  const query = fold(typed);
  if (query === "") return null;
  const repeated = [...query].every((char) => char === query[0]);
  const search = repeated ? query[0] : query;
  const count = labels.length;
  // Con varias letras distintas se queda en la actual si sigue valiendo.
  const start = repeated ? current + 1 : Math.max(current, 0);
  for (let offset = 0; offset < count; offset++) {
    const index = (start + offset) % count;
    if (!disabled[index] && fold(labels[index] ?? "").startsWith(search)) return index;
  }
  return null;
}
