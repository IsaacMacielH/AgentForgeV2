import { describe, expect, it } from "vitest";
import type { RamaGit } from "./generated/RamaGit";
import type { WorktreeGit } from "./generated/WorktreeGit";
import {
  defaultBase,
  freeBranches,
  integrateSummary,
  parseSetup,
  validBranchName,
  worktreeProblem,
} from "./worktrees";

const rama = (nombre: string, extra: { actual?: boolean; remota?: boolean } = {}): RamaGit => ({
  nombre,
  actual: extra.actual ?? false,
  remota: extra.remota ?? false,
});

const worktree = (ruta: string, nombre: string | null, principal = false): WorktreeGit => ({
  ruta,
  rama: nombre,
  principal,
});

describe("validBranchName", () => {
  it("acepta lo mismo que el núcleo", () => {
    for (const good of ["fix/login", "v1.2", "a_b-c", "tarea/uno", "a".repeat(100)]) {
      expect(validBranchName(good), good).toBe(true);
    }
  });

  it("rechaza lo mismo que el núcleo", () => {
    for (const bad of ["", "-x", "/x", "x/", "a..b", "a//b", "x.lock", "con espacio", "mal nombre", "ñ", "a".repeat(101)]) {
      expect(validBranchName(bad), bad).toBe(false);
    }
  });
});

describe("freeBranches", () => {
  it("las locales que no están abiertas en ningún worktree", () => {
    const ramas = [rama("main", { actual: true }), rama("libre"), rama("ocupada"), rama("origin/main", { remota: true })];
    const worktrees = [worktree("D:\\Apps", "main", true), worktree("D:\\Apps.worktrees\\o", "ocupada"), worktree("D:\\x", null)];
    expect(freeBranches(ramas, worktrees).map((known) => known.nombre)).toEqual(["libre"]);
  });

  it("sin worktrees, todas las locales", () => {
    expect(freeBranches([rama("a"), rama("b")], []).map((known) => known.nombre)).toEqual(["a", "b"]);
  });
});

describe("defaultBase", () => {
  it("prefiere origin/main, origin/master, main y master, por ese orden", () => {
    const all = [rama("master"), rama("main"), rama("origin/master", { remota: true }), rama("origin/main", { remota: true })];
    expect(defaultBase(all)).toBe("origin/main");
    expect(defaultBase(all.slice(0, 3))).toBe("origin/master");
    expect(defaultBase(all.slice(0, 2))).toBe("main");
    expect(defaultBase(all.slice(0, 1))).toBe("master");
  });

  it("sin ninguna de esas, la actual, aunque no haya remoto", () => {
    expect(defaultBase([rama("dev"), rama("trunk", { actual: true })])).toBe("trunk");
  });

  it("sin ramas, null", () => {
    expect(defaultBase([])).toBeNull();
  });
});

describe("worktreeProblem", () => {
  const ramas = [rama("main", { actual: true }), rama("libre"), rama("ocupada"), rama("origin/remota", { remota: true })];
  const worktrees = [worktree("D:\\Apps", "main", true), worktree("D:\\Apps.worktrees\\o", "ocupada")];

  it("una rama nueva: vacía, inválida o que ya existe", () => {
    expect(worktreeProblem({ nueva: true, rama: "" }, ramas, worktrees)).toBe("Escribe el nombre de la rama.");
    expect(worktreeProblem({ nueva: true, rama: "mal nombre" }, ramas, worktrees)).toBe(
      "mal nombre no vale como nombre de rama.",
    );
    expect(worktreeProblem({ nueva: true, rama: "libre" }, ramas, worktrees)).toBe("Ya existe una rama libre.");
    expect(worktreeProblem({ nueva: true, rama: "tarea/uno" }, ramas, worktrees)).toBeNull();
    // Una remota con ese nombre no impide crear la local.
    expect(worktreeProblem({ nueva: true, rama: "origin/remota" }, ramas, worktrees)).toBeNull();
  });

  it("una rama existente: sin elegir, que no existe o que ya está abierta", () => {
    expect(worktreeProblem({ nueva: false, rama: "" }, ramas, worktrees)).toBe("Elige una rama.");
    expect(worktreeProblem({ nueva: false, rama: "nada" }, ramas, worktrees)).toBe("No existe una rama nada.");
    expect(worktreeProblem({ nueva: false, rama: "ocupada" }, ramas, worktrees)).toBe(
      "Esa rama ya está abierta en otra carpeta.",
    );
    expect(worktreeProblem({ nueva: false, rama: "libre" }, ramas, worktrees)).toBeNull();
  });
});

describe("parseSetup", () => {
  it("un comando por línea, recortado y sin líneas vacías", () => {
    expect(parseSetup("npm ci\r\n\n   \n  cargo fetch  \nnpm run build")).toEqual(["npm ci", "cargo fetch", "npm run build"]);
  });

  it("un texto vacío no da ninguno", () => {
    expect(parseSetup("")).toEqual([]);
    expect(parseSetup("\n \n")).toEqual([]);
  });
});

describe("integrateSummary", () => {
  it("un commit, en singular", () => {
    expect(integrateSummary(1, "main")).toBe("Integrar 1 commit en main");
  });

  it("varios commits, en plural", () => {
    expect(integrateSummary(3, "main")).toBe("Integrar 3 commits en main");
    expect(integrateSummary(0, "develop")).toBe("Integrar 0 commits en develop");
  });
});
