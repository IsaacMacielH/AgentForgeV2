// Disparadores del compositor: un carácter al principio de una palabra («@», «/», «#», «$») abre un
// selector en línea. Lógica pura, sin React: la usan el compositor y sus selectores.

export type TriggerChar = "@" | "/" | "#" | "$";

/** Un disparador activo: su carácter, dónde empieza en el texto y lo escrito detrás. */
export type Trigger = { char: TriggerChar; start: number; query: string };

const TRIGGER_CHARS: readonly string[] = ["@", "/", "#", "$"];

/** Lo que más puede medir lo escrito tras el disparador. */
const MAX_QUERY = 64;

function isBlank(char: string): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r";
}

/** El disparador bajo el cursor, o `null`. */
export function findTrigger(text: string, caret: number, enabled: readonly TriggerChar[]): Trigger | null {
  if (caret < 0 || caret > text.length) return null;
  // La palabra va desde el último espacio, tabulador o salto de línea hasta el cursor.
  let start = caret;
  while (start > 0 && !isBlank(text[start - 1])) start -= 1;
  if (start === caret) return null;
  const char = text[start] as TriggerChar;
  if (!enabled.includes(char)) return null;
  if (char === "/" && start !== 0) return null;
  const query = text.slice(start + 1, caret);
  if (query.length > MAX_QUERY) return null;
  for (const other of query) if (TRIGGER_CHARS.includes(other)) return null;
  return { char, start, query };
}

/**
 * Sustituye el disparador por `replacement` seguido de un espacio. Devuelve el texto y dónde queda el cursor.
 * El carácter del disparador se queda: `replacement` ocupa el lugar de lo escrito detrás, hasta `caret`.
 */
export function applyTrigger(
  text: string,
  trigger: Trigger,
  caret: number,
  replacement: string,
): { text: string; caret: number } {
  const head = text.slice(0, trigger.start + 1) + replacement + " ";
  return { text: head + text.slice(caret), caret: head.length };
}
