// Las notas, los todos y los planes de un proyecto (fase OC-34): lo que el panel calcula sin React.
import type { Conocimiento } from "./generated/Conocimiento";
import type { TipoConocimiento } from "./generated/TipoConocimiento";

/** Lo más largo que mide una vista previa. */
const PREVIEW_MAX = 120;

/** Las entradas de un tipo, en el orden en que llegaron. */
export function ofType(entries: readonly Conocimiento[], tipo: TipoConocimiento): Conocimiento[] {
  return entries.filter((entry) => entry.tipo === tipo);
}

/** Una línea sin las marcas de Markdown: encabezado, cita, lista, casilla y énfasis. */
function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^(```|~~~).*$/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^(>\s*)+/, "")
    .replace(/^([-*+]|\d+[.)])\s+/, "")
    .replace(/^\[[ xX]\]\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\s)[*_](\S)/g, "$1$2")
    .replace(/(\S)[*_](\s|$)/g, "$1$2")
    .trim();
}

/** La primera línea no vacía del texto, sin marcas de Markdown, hasta 120 caracteres. */
export function preview(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const plain = plainLine(line);
    if (!plain) continue;
    return plain.length > PREVIEW_MAX ? `${plain.slice(0, PREVIEW_MAX - 1)}…` : plain;
  }
  return "";
}

const STEPS_HEADING = /^##\s+(Pasos|Steps)\s*$/i;
const SECTION_END = /^#{1,2}\s/;
const CHECKBOX = /^\s*([-*+]|\d+[.)])\s+\[([ xX])\]/;

/** «3 de 5» a partir de las casillas `- [ ]` y `- [x]` bajo un encabezado `## Pasos` o `## Steps`. `null` si el plan no tiene esa sección. */
export function planProgressOf(text: string): { done: number; total: number } | null {
  let inside = false;
  let found = false;
  let done = 0;
  let total = 0;
  for (const line of text.split(/\r?\n/)) {
    if (STEPS_HEADING.test(line.trim())) {
      inside = true;
      found = true;
      continue;
    }
    if (inside && SECTION_END.test(line)) inside = false;
    if (!inside) continue;
    const box = CHECKBOX.exec(line);
    if (!box) continue;
    total += 1;
    if (box[2] !== " ") done += 1;
  }
  return found ? { done, total } : null;
}

/** Lo que se inserta en el compositor al enviar un todo. */
export function todoPrompt(todo: Conocimiento): string {
  return `Haz esta tarea del proyecto: ${todo.titulo}`;
}

/** Lo que se inserta al enviar un plan. */
export function planPrompt(plan: Conocimiento): string {
  return `Implementa este plan del proyecto, «${plan.titulo}»:\n\n${plan.texto}`;
}

/** Quién la escribió: «Tú» o el nombre de la CLI. */
export function authorLabel(entry: Conocimiento, agentName: (id: string) => string): string {
  return entry.agente === null ? "Tú" : agentName(entry.agente);
}
