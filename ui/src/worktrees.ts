// Lógica pura del diálogo «Nuevo worktree»: qué rama vale, cuáles están libres, qué base sale elegida y por qué
// no se puede crear. NewWorktreeDialog.tsx solo pinta.
import type { RamaGit } from "./generated/RamaGit";
import type { WorktreeGit } from "./generated/WorktreeGit";

const BRANCH_CHARS = /^[A-Za-z0-9/_.-]+$/;

/** Las bases preferidas, por orden. Si no hay ninguna, la rama actual. */
const PREFERRED_BASES = ["origin/main", "origin/master", "main", "master"];

/** Lo mismo que valida el núcleo para una rama nueva. */
export function validBranchName(name: string): boolean {
  return (
    name.length >= 1 &&
    name.length <= 100 &&
    BRANCH_CHARS.test(name) &&
    !name.startsWith("-") &&
    !name.startsWith("/") &&
    !name.endsWith("/") &&
    !name.endsWith(".lock") &&
    !name.includes("..") &&
    !name.includes("//")
  );
}

/** Las ramas locales que se pueden abrir en un worktree: las que no están ya en uno. */
export function freeBranches(ramas: readonly RamaGit[], worktrees: readonly WorktreeGit[]): RamaGit[] {
  const taken = new Set(worktrees.flatMap((worktree) => (worktree.rama === null ? [] : [worktree.rama])));
  return ramas.filter((rama) => !rama.remota && !taken.has(rama.nombre));
}

/** La base que sale elegida: `origin/main`, `origin/master`, `main`, `master` o la actual, por ese orden; `null` si no hay ramas. */
export function defaultBase(ramas: readonly RamaGit[]): string | null {
  for (const name of PREFERRED_BASES) {
    if (ramas.some((rama) => rama.nombre === name)) return name;
  }
  // En un commit suelto no hay rama actual: la primera de la lista.
  return ramas.find((rama) => rama.actual)?.nombre ?? ramas[0]?.nombre ?? null;
}

/** Por qué no se puede crear, o `null`. */
export function worktreeProblem(
  form: { nueva: boolean; rama: string },
  ramas: readonly RamaGit[],
  worktrees: readonly WorktreeGit[],
): string | null {
  const { nueva, rama } = form;
  const exists = ramas.some((known) => !known.remota && known.nombre === rama);
  if (nueva) {
    if (rama === "") return "Escribe el nombre de la rama.";
    if (!validBranchName(rama)) return `${rama} no vale como nombre de rama.`;
    if (exists) return `Ya existe una rama ${rama}.`;
    return null;
  }
  if (rama === "") return "Elige una rama.";
  if (!exists) return `No existe una rama ${rama}.`;
  if (worktrees.some((worktree) => worktree.rama === rama)) return "Esa rama ya está abierta en otra carpeta.";
  return null;
}

/** Los comandos de un texto de varias líneas: una por línea, sin vacías. */
export function parseSetup(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** El texto del botón del diálogo «Integrar en el proyecto»: «Integrar 1 commit en main», «Integrar 3 commits en main». */
export function integrateSummary(n: number, destino: string): string {
  return `Integrar ${n} ${n === 1 ? "commit" : "commits"} en ${destino}`;
}
