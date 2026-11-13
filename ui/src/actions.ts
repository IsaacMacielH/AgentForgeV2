// Las acciones de cada proyecto: cuál está en marcha, si una vale y cómo cambia la lista. Lógica pura, sin React.
import type { AccionProyecto } from "./generated/AccionProyecto";
import type { TerminalInfo } from "./generated/TerminalInfo";

/** Lo que más puede medir un nombre, como en el núcleo. */
const MAX_NAME = 40;
/** Lo que más puede medir un comando, como en el núcleo. */
const MAX_COMMAND = 2000;

/** La terminal en marcha de esa acción en ese proyecto, si la hay. */
export function runningAction(
  terminals: readonly TerminalInfo[],
  espacio: string,
  accion: string,
): TerminalInfo | undefined {
  return terminals.find(
    (terminal) =>
      terminal.espacio === espacio && terminal.accion === accion && terminal.state.estado === "running",
  );
}

/** Por qué no vale, o `null` si vale. Mismas reglas que el núcleo: nombre de 1 a 40, comando de 1 a 2000 y en una línea. */
export function actionProblem(accion: Pick<AccionProyecto, "nombre" | "comando">): string | null {
  const nombre = accion.nombre.trim();
  if (nombre === "") return "Escribe un nombre.";
  if ([...nombre].length > MAX_NAME) return `El nombre pasa de ${MAX_NAME} caracteres.`;
  const comando = accion.comando.trim();
  if (comando === "") return "Escribe un comando.";
  if ([...comando].length > MAX_COMMAND) return `El comando pasa de ${MAX_COMMAND} caracteres.`;
  if (/[\r\n]/.test(accion.comando)) return "El comando tiene un salto de línea: escribe uno solo.";
  return null;
}

/** La lista con una acción añadida o sustituida (por id; una nueva lleva id ""). */
export function upsertAction(list: readonly AccionProyecto[], accion: AccionProyecto): AccionProyecto[] {
  if (accion.id !== "" && list.some((known) => known.id === accion.id)) {
    return list.map((known) => (known.id === accion.id ? accion : known));
  }
  return [...list, accion];
}

/** La lista sin esa acción. */
export function removeAction(list: readonly AccionProyecto[], id: string): AccionProyecto[] {
  return list.filter((known) => known.id !== id);
}
