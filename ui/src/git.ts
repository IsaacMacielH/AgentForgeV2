// Funciones puras para el panel de Git: clasificar cambios, nombres y validación. Sin React.
import type { ArchivoGit } from "./generated/ArchivoGit";
import type { CambioGit } from "./generated/CambioGit";
import type { EstadoGit } from "./generated/EstadoGit";
import type { RamaGit } from "./generated/RamaGit";
import { validBranchName } from "./worktrees";

export { validBranchName } from "./worktrees";

/** Las ramas locales, la actual primero y el resto por nombre. */
export function localBranches(ramas: readonly RamaGit[]): RamaGit[] {
  const locals = ramas.filter((r) => !r.remota);
  const actual = locals.find((r) => r.actual);
  const rest = locals.filter((r) => !r.actual).sort((a, b) => a.nombre.localeCompare(b.nombre));
  return actual ? [actual, ...rest] : rest;
}

/** Por qué no se puede crear esa rama, o `null`: nombre no válido o ya existe. */
export function newBranchProblem(name: string, ramas: readonly RamaGit[]): string | null {
  if (name === "") {
    return "Escribe el nombre de la rama.";
  }
  if (!validBranchName(name)) {
    return "El nombre no es válido para una rama de Git.";
  }
  if (ramas.some((r) => !r.remota && r.nombre === name)) {
    return "Ya existe una rama con ese nombre.";
  }
  return null;
}

/** Los 7 primeros caracteres de un hash. */
export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/** Los archivos con algo preparado y los que tienen algo sin preparar. Uno puede estar en los dos. */
export function splitChanges(estado: EstadoGit): { staged: ArchivoGit[]; unstaged: ArchivoGit[] } {
  const staged: ArchivoGit[] = [];
  const unstaged: ArchivoGit[] = [];
  for (const archivo of estado.archivos) {
    if (archivo.preparado !== null) {
      staged.push(archivo);
    }
    if (archivo.sin_preparar !== null) {
      unstaged.push(archivo);
    }
  }
  return { staged, unstaged };
}

/** Una letra para el cambio: A, M, D, R o ? (sin seguir). */
export function changeLetter(change: CambioGit): string {
  switch (change) {
    case "anadido":
      return "A";
    case "modificado":
      return "M";
    case "eliminado":
      return "D";
    case "renombrado":
      return "R";
    case "sin_seguir":
      return "?";
  }
}

/** Su nombre en palabras: «añadido», «modificado», «borrado», «renombrado», «sin seguir». */
export function changeLabel(change: CambioGit): string {
  switch (change) {
    case "anadido":
      return "añadido";
    case "modificado":
      return "modificado";
    case "eliminado":
      return "borrado";
    case "renombrado":
      return "renombrado";
    case "sin_seguir":
      return "sin seguir";
  }
}

/** Por qué no se puede confirmar, o `null`: nada preparado, mensaje vacío, o un agente trabajando. */
export function commitProblem(estado: EstadoGit, message: string, busy: boolean): string | null {
  if (busy) {
    return "Un agente está trabajando.";
  }
  if (!estado.archivos.some((archivo) => archivo.preparado !== null)) {
    return "No hay cambios preparados.";
  }
  if (!message.trim()) {
    return "Escribe el mensaje del commit.";
  }
  return null;
}

/** «main», «main · 2 por subir», «main · 1 por bajar», o «commit suelto». */
export function branchLine(estado: EstadoGit): string {
  if (!estado.rama) {
    return "commit suelto";
  }
  const parts: string[] = [];
  if (estado.por_delante > 0) {
    parts.push(`${estado.por_delante} por subir`);
  }
  if (estado.por_detras > 0) {
    parts.push(`${estado.por_detras} por bajar`);
  }
  if (parts.length === 0) {
    return estado.rama;
  }
  return `${estado.rama} · ${parts.join(" · ")}`;
}
