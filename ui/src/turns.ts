// Los turnos del transcript (inventory.md, 7): cada uno empieza en un mensaje del usuario. Al terminar, su
// actividad se pliega bajo una fila «Trabajó durante 24 s» que la despliega, y el navegador de turnos tiene un
// punto por cada uno. Sin DOM: lo prueba Vitest.
import { type Row, summarize } from "./rows";

/** La fila que pliega la actividad de un turno terminado. */
export type WorkedRow = { kind: "worked"; key: string; turn: string; label: string; open: boolean; end?: Row["end"] };

export type ShownRow = Row | WorkedRow;

/** «24 s», «3 min 5 s», «1 h 2 min». */
export function duration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** La clave de cada turno: la de su mensaje del usuario, o «inicio» para lo que va antes del primero. */
export function turnKeys(rows: Row[]): string[] {
  let turn = "inicio";
  return rows.map((row) => {
    if (row.kind === "user") turn = row.key;
    return turn;
  });
}

/**
 * Las filas que se ven. En cada turno terminado con actividad, una fila «Trabajó…» va tras el mensaje del
 * usuario y, mientras está plegada, la actividad no se ve; si la última fila del turno era actividad, su pie
 * pasa a la anterior que se ve. El turno en curso se ve entero, sin plegar.
 *
 * La duración solo se sabe de los turnos que terminaron con la ventana abierta (`ends`): el núcleo guarda
 * cuándo empieza cada mensaje, no cuándo acaba. Sin ella, la fila dice lo que hizo.
 *
 * Con `expandAll` (Ajustes → Apariencia → «A la vista»), los turnos salen desplegados y `open` dice cuáles
 * se plegaron a mano.
 */
export function foldTurns(
  rows: Row[],
  {
    open,
    running,
    ends,
    expandAll = false,
  }: { open: ReadonlySet<string>; running: boolean; ends: ReadonlyMap<string, number>; expandAll?: boolean },
): ShownRow[] {
  const keys = turnKeys(rows);
  const last = keys.at(-1);
  const shown: ShownRow[] = [];
  let index = 0;
  while (index < rows.length) {
    const turn = keys[index];
    let end = index;
    while (end < rows.length && keys[end] === turn) end++;
    const slice = rows.slice(index, end);
    index = end;
    const activity = slice.filter((row) => row.kind === "activity");
    if (activity.length === 0 || (running && turn === last)) {
      shown.push(...slice);
      continue;
    }
    const expanded = expandAll ? !open.has(turn) : open.has(turn);
    const user = slice[0].kind === "user" ? slice[0] : undefined;
    const finished = user ? ends.get(turn) : undefined;
    const parts = activity.flatMap((row) => (row.kind === "activity" ? row.parts : []));
    const worked: WorkedRow = {
      kind: "worked",
      key: `${turn}:trabajo`,
      turn,
      open: expanded,
      label:
        user && finished !== undefined
          ? `Trabajó durante ${duration(finished - user.at)}`
          : `Trabajó: ${summarize(parts)}`,
    };
    const body: ShownRow[] = [worked];
    let pending: Row["end"];
    for (const row of user ? slice.slice(1) : slice) {
      if (row.kind === "activity" && !expanded) {
        pending = row.end ?? pending;
        continue;
      }
      body.push(row);
    }
    // El pie de una respuesta que acababa en actividad plegada va a la última fila que se ve.
    const tail = body.at(-1);
    if (pending && tail && !tail.end) body[body.length - 1] = { ...tail, end: pending };
    if (user) shown.push(user);
    shown.push(...body);
  }
  return shown;
}

/** El turno que se está mirando: el último cuyo mensaje empieza por encima de `line` (px del contenido). */
export function currentTurn(starts: { turn: string; start: number }[], line: number): string | null {
  let current: string | null = starts[0]?.turn ?? null;
  for (const { turn, start } of starts) {
    if (start <= line) current = turn;
    else break;
  }
  return current;
}
