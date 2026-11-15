import type { DetalleGitHub } from "./generated/DetalleGitHub";
import type { ItemGitHub } from "./generated/ItemGitHub";
import { normalize } from "./search";

/** Los que contienen `query` en el número, el título o el autor, sin mayúsculas ni acentos. */
export function filterItems(items: readonly ItemGitHub[], query: string): ItemGitHub[] {
  const q = normalize(query).trim();
  if (!q) return [...items];
  return items.filter((item) => {
    const num = `#${item.numero}`;
    return (
      num.includes(q) ||
      normalize(item.titulo).includes(q) ||
      normalize(item.autor).includes(q)
    );
  });
}

/** «Abierta», «Cerrada», «Fusionada» o el estado tal cual. */
export function stateLabel(state: string): string {
  switch (state.toUpperCase()) {
    case "OPEN":
      return "Abierta";
    case "CLOSED":
      return "Cerrada";
    case "MERGED":
      return "Fusionada";
    default:
      return state;
  }
}

/** El bloque que va al compositor. */
export function issueDraft(repositorio: string, detalle: DetalleGitHub): string {
  const header = [
    `<issue-de-github numero="${detalle.numero}" repositorio="${repositorio}">`,
    `Título: ${detalle.titulo}`,
    `Estado: ${detalle.estado}`,
    `Autor: ${detalle.autor}`,
    `URL: ${detalle.url}`,
  ].join("\n");
  const trimmed = detalle.cuerpo.trim();
  const body = trimmed ? `\n\n${trimmed}` : "";
  return `${header}${body}\n</issue-de-github>`;
}
