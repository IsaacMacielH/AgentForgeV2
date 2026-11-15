// Funciones puras para el panel de Git: clasificar cambios, nombres y validación. Sin React.
import type { ArchivoGit } from "./generated/ArchivoGit";
import type { CambioGit } from "./generated/CambioGit";
import type { EstadoGit } from "./generated/EstadoGit";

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
