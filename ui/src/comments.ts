// Comentarios sobre líneas (fase OC-18): elegir un rango por sus números y escribir el texto que va al
// compositor con el archivo, las líneas y lo citado; OC-19 añade la cita sin comentario. Lógica pura; los
// comentarios no se guardan.

/** Un rango de líneas elegido en un archivo. `side` dice de qué numeración son. */
export type LineRange = { path: string; side: "old" | "new"; from: number; to: number };

/** Cuántas líneas se citan como mucho; el resto se resume con `> …`. */
const MAX_QUOTED = 12;

/** Extiende o empieza un rango: sin `shift` empieza uno de una línea; con `shift` y un rango del mismo archivo y lado, lo extiende hasta `line`. */
export function pickLine(
  current: LineRange | null,
  path: string,
  side: "old" | "new",
  line: number,
  shift: boolean,
): LineRange {
  if (shift && current && current.path === path && current.side === side) {
    return { path, side, from: Math.min(current.from, line), to: Math.max(current.to, line) };
  }
  return { path, side, from: line, to: line };
}

/** La primera línea (archivo y líneas) y las líneas citadas con `> `, como mucho `MAX_QUOTED`. */
function quoteRows(range: LineRange, quoted: readonly string[]): string[] {
  const where = range.from === range.to ? `línea ${range.from}` : `líneas ${range.from}-${range.to}`;
  const rows = [`Sobre \`${range.path}\`, ${where}:`];
  for (const line of quoted.slice(0, MAX_QUOTED)) rows.push(`> ${line}`);
  if (quoted.length > MAX_QUOTED) rows.push("> …");
  return rows;
}

/** El texto que va al compositor. */
export function formatComment(range: LineRange, quoted: readonly string[], note: string): string {
  const rows = quoteRows(range, quoted);
  rows.push(note.trim());
  return rows.join("\n");
}

/** Cita sin comentario: la primera línea de `formatComment` y las líneas citadas, sin nota. */
export function formatQuote(range: LineRange, quoted: readonly string[]): string {
  return quoteRows(range, quoted).join("\n");
}
