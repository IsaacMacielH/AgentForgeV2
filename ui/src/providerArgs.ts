// Argumentos extra locales por proveedor (PP-12): el campo de Ajustes escribe tokens separados por
// espacios o uno por línea; este módulo los parte sin pasar por un shell y los vuelve a juntar para
// mostrarlos. La validación de verdad la hace el núcleo (validate_extra_args en af-providers): aquí
// solo se trocea y se busca la entrada guardada.
import type { ArgumentosProveedor } from "./generated/ArgumentosProveedor";
import type { EspacioId } from "./generated/EspacioId";

/** Los proveedores que admiten argumentos extra. `agy` y Openference no (Q11 y configuración propia). */
export const PROVEEDORES_CON_ARGUMENTOS: readonly string[] = ["claude", "codex", "opencode"];

/** El motivo que el núcleo da para `agy` y Openference, tal cual, para enseñarlo en su sitio. */
export function mensajeSinArgumentos(proveedor: string): string | null {
  if (proveedor === "agy") {
    return "Agy no admite argumentos extra: se lanza tal cual está configurado.";
  }
  if (proveedor === "openference") {
    return "Openference se configura con sus controles propios en Ajustes.";
  }
  return null;
}

/**
 * Parte el texto del campo en tokens, estilo shell pero sin ejecutar nada: los espacios y los saltos
 * de línea separan; las comillas simples guardan su contenido literal; las dobles admiten `\"` y `\\`;
 * fuera de comillas, la barra invertida es literal (las rutas de Windows no se escapan). Una comilla
 * sin cerrar se queda con lo que haya hasta el final.
 */
export function splitArgs(texto: string): string[] {
  const tokens: string[] = [];
  let actual = "";
  let abierto = false;
  let comilla: "'" | '"' | null = null;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comilla === "'") {
      if (ch === "'") comilla = null;
      else actual += ch;
      continue;
    }
    if (comilla === '"') {
      if (ch === '"') {
        comilla = null;
        continue;
      }
      if (ch === "\\" && (texto[i + 1] === '"' || texto[i + 1] === "\\")) {
        actual += texto[i + 1];
        i++;
        continue;
      }
      actual += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      comilla = ch;
      abierto = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      if (abierto) {
        tokens.push(actual);
        actual = "";
        abierto = false;
      }
      continue;
    }
    actual += ch;
    abierto = true;
  }
  if (abierto) tokens.push(actual);
  return tokens;
}

/** Une los tokens para el campo, uno por línea; los que llevan espacios o comillas van entre comillas dobles. */
export function joinArgs(args: readonly string[]): string {
  return args
    .map((arg) =>
      arg === "" || /[\s"']/.test(arg) ? `"${arg.replace(/["\\]/g, (ch) => `\\${ch}`)}"` : arg,
    )
    .join("\n");
}

/** Los argumentos guardados de un proveedor en un ámbito (`null`: los globales). Vacío si no hay entrada. */
export function providerArgsFor(
  lista: readonly ArgumentosProveedor[],
  proveedor: string,
  espacio: EspacioId | null,
): string[] {
  return lista.find((entrada) => entrada.proveedor === proveedor && entrada.espacio === espacio)
    ?.argumentos ?? [];
}