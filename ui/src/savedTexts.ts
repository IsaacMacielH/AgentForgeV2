// Comandos y snippets: qué vale en cada proyecto, cómo se filtra lo escrito y cómo se pinta en el selector.
// Lógica pura, sin React.
import type { TextoGuardado } from "./generated/TextoGuardado";
import type { TipoTexto } from "./generated/TipoTexto";
import type { PickerItem } from "./InlinePicker";

/** Lo que más puede medir un nombre. */
const MAX_NAME = 32;

/** Lo mismo que valida el núcleo: 1 a 32 caracteres, a-z, 0-9 y guion, sin empezar por guion. */
export function validName(name: string): boolean {
  return name.length >= 1 && name.length <= MAX_NAME && /^[a-z0-9][a-z0-9-]*$/.test(name);
}

/** Los de un tipo que valen en ese proyecto. Uno del proyecto tapa al global del mismo nombre. Orden alfabético. */
export function textsFor(all: readonly TextoGuardado[], tipo: TipoTexto, espacio: string): TextoGuardado[] {
  const byName = new Map<string, TextoGuardado>();
  for (const texto of all) {
    if (texto.tipo !== tipo) continue;
    if (texto.espacio !== null && texto.espacio !== espacio) continue;
    const known = byName.get(texto.nombre);
    // El del proyecto gana; entre dos del mismo ámbito, el primero.
    if (!known || (known.espacio === null && texto.espacio !== null)) byName.set(texto.nombre, texto);
  }
  return [...byName.values()].sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));
}

/** Filtra por lo escrito: primero los que empiezan por `query`, después los que la contienen en el nombre o en la descripción. */
export function filterTexts(list: readonly TextoGuardado[], query: string): TextoGuardado[] {
  const needle = query.toLowerCase();
  if (needle === "") return [...list];
  const starts: TextoGuardado[] = [];
  const contains: TextoGuardado[] = [];
  for (const texto of list) {
    if (texto.nombre.startsWith(needle)) starts.push(texto);
    else if (texto.nombre.includes(needle) || texto.descripcion.toLowerCase().includes(needle)) contains.push(texto);
  }
  return [...starts, ...contains];
}

/** El texto con ese id, para recuperar el elegido a partir de su fila del selector (`PickerItem.id` es el id). */
export function findText(list: readonly TextoGuardado[], id: string): TextoGuardado | undefined {
  return list.find((texto) => texto.id === id);
}

/** Filas para el selector: `label` es el prefijo más el nombre, `detail` la descripción. */
export function toPickerItems(list: readonly TextoGuardado[], prefix: "/" | "#"): PickerItem[] {
  return list.map((texto) => ({
    id: texto.id,
    label: prefix + texto.nombre,
    ...(texto.descripcion && { detail: texto.descripcion }),
  }));
}
