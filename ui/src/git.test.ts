import { describe, expect, it } from "vitest";
import type { ArchivoGit } from "./generated/ArchivoGit";
import type { EstadoGit } from "./generated/EstadoGit";
import type { RamaGit } from "./generated/RamaGit";
import {
  branchLine,
  changeLabel,
  changeLetter,
  commitProblem,
  localBranches,
  newBranchProblem,
  shortHash,
  splitChanges,
  validBranchName,
} from "./git";

const dummyBranch = (nombre: string, actual = false, remota = false): RamaGit => ({
  nombre,
  actual,
  remota,
});

const dummyFile = (
  ruta: string,
  preparado: ArchivoGit["preparado"] = null,
  sin_preparar: ArchivoGit["sin_preparar"] = null,
  conflicto = false,
): ArchivoGit => ({
  ruta,
  ruta_anterior: null,
  preparado,
  sin_preparar,
  conflicto,
});

const dummyEstado = (
  archivos: ArchivoGit[] = [],
  rama: string | null = "main",
  por_delante = 0,
  por_detras = 0,
): EstadoGit => ({
  rama,
  por_delante,
  por_detras,
  archivos,
});

describe("splitChanges", () => {
  it("separa cambios preparados y sin preparar, permitiendo un archivo en ambos", () => {
    const soloPreparado = dummyFile("a.txt", "anadido", null);
    const soloSinPreparar = dummyFile("b.txt", null, "modificado");
    const enAmbos = dummyFile("c.txt", "modificado", "modificado");

    const estado = dummyEstado([soloPreparado, soloSinPreparar, enAmbos]);
    const { staged, unstaged } = splitChanges(estado);

    expect(staged).toEqual([soloPreparado, enAmbos]);
    expect(unstaged).toEqual([soloSinPreparar, enAmbos]);
  });

  it("devuelve listas vacías si no hay archivos", () => {
    const { staged, unstaged } = splitChanges(dummyEstado());
    expect(staged).toEqual([]);
    expect(unstaged).toEqual([]);
  });
});

describe("changeLetter", () => {
  it("devuelve la letra esperada para cada cambio", () => {
    expect(changeLetter("anadido")).toBe("A");
    expect(changeLetter("modificado")).toBe("M");
    expect(changeLetter("eliminado")).toBe("D");
    expect(changeLetter("renombrado")).toBe("R");
    expect(changeLetter("sin_seguir")).toBe("?");
  });
});

describe("changeLabel", () => {
  it("devuelve la etiqueta esperada para cada cambio", () => {
    expect(changeLabel("anadido")).toBe("añadido");
    expect(changeLabel("modificado")).toBe("modificado");
    expect(changeLabel("eliminado")).toBe("borrado");
    expect(changeLabel("renombrado")).toBe("renombrado");
    expect(changeLabel("sin_seguir")).toBe("sin seguir");
  });
});

describe("commitProblem", () => {
  it("devuelve null cuando todo es válido", () => {
    const estado = dummyEstado([dummyFile("a.txt", "anadido", null)]);
    expect(commitProblem(estado, "feat: primer commit", false)).toBeNull();
  });

  it("avisa si un agente está trabajando", () => {
    const estado = dummyEstado([dummyFile("a.txt", "anadido", null)]);
    expect(commitProblem(estado, "feat: primer commit", true)).toBe("Un agente está trabajando.");
  });

  it("avisa si no hay nada preparado", () => {
    const estado = dummyEstado([dummyFile("a.txt", null, "modificado")]);
    expect(commitProblem(estado, "feat: primer commit", false)).toBe("No hay cambios preparados.");
  });

  it("avisa si el mensaje está vacío o solo contiene espacios", () => {
    const estado = dummyEstado([dummyFile("a.txt", "anadido", null)]);
    expect(commitProblem(estado, "", false)).toBe("Escribe el mensaje del commit.");
    expect(commitProblem(estado, "   \n\t ", false)).toBe("Escribe el mensaje del commit.");
  });
});

describe("branchLine", () => {
  it("muestra las cuatro formas principales de la línea de rama", () => {
    // 1. Rama limpia sin desvíos
    expect(branchLine(dummyEstado([], "main", 0, 0))).toBe("main");
    // 2. Con commits por subir
    expect(branchLine(dummyEstado([], "main", 2, 0))).toBe("main · 2 por subir");
    // 3. Con commits por bajar
    expect(branchLine(dummyEstado([], "main", 0, 1))).toBe("main · 1 por bajar");
    // 4. Commit suelto (detached HEAD)
    expect(branchLine(dummyEstado([], null, 0, 0))).toBe("commit suelto");
  });

  it("muestra tanto por subir como por bajar si ambos aplican", () => {
    expect(branchLine(dummyEstado([], "main", 2, 1))).toBe("main · 2 por subir · 1 por bajar");
  });
});

describe("localBranches", () => {
  it("filtra las remotas y devuelve la actual primero y el resto ordenadas por nombre", () => {
    const ramas = [
      dummyBranch("main", false, false),
      dummyBranch("feat/b", false, false),
      dummyBranch("feat/a", true, false),
      dummyBranch("origin/main", false, true),
      dummyBranch("origin/feat/b", false, true),
    ];
    const resultado = localBranches(ramas);
    expect(resultado.map((r) => r.nombre)).toEqual(["feat/a", "feat/b", "main"]);
    expect(resultado[0].actual).toBe(true);
  });

  it("ordena por nombre si ninguna es actual (commit suelto)", () => {
    const ramas = [
      dummyBranch("zeta", false, false),
      dummyBranch("alfa", false, false),
      dummyBranch("beta", false, false),
    ];
    expect(localBranches(ramas).map((r) => r.nombre)).toEqual(["alfa", "beta", "zeta"]);
  });

  it("devuelve array vacío si no hay ramas locales", () => {
    expect(localBranches([dummyBranch("origin/main", false, true)])).toEqual([]);
    expect(localBranches([])).toEqual([]);
  });
});

describe("validBranchName", () => {
  it("valida nombres de rama válidos e inválidos", () => {
    expect(validBranchName("main")).toBe(true);
    expect(validBranchName("tarea/nueva-123")).toBe(true);
    expect(validBranchName("")).toBe(false);
    expect(validBranchName("-rama")).toBe(false);
    expect(validBranchName("con espacio")).toBe(false);
    expect(validBranchName("a..b")).toBe(false);
  });
});

describe("newBranchProblem", () => {
  const ramas = [
    dummyBranch("main", true, false),
    dummyBranch("existente", false, false),
    dummyBranch("origin/remota", false, true),
  ];

  it("detecta nombre vacío", () => {
    expect(newBranchProblem("", ramas)).toBe("Escribe el nombre de la rama.");
  });

  it("detecta nombres no válidos", () => {
    expect(newBranchProblem("mal nombre", ramas)).toBe("El nombre no es válido para una rama de Git.");
    expect(newBranchProblem("-guion", ramas)).toBe("El nombre no es válido para una rama de Git.");
    expect(newBranchProblem("rama..doble", ramas)).toBe("El nombre no es válido para una rama de Git.");
  });

  it("detecta ramas que ya existen localmente", () => {
    expect(newBranchProblem("main", ramas)).toBe("Ya existe una rama con ese nombre.");
    expect(newBranchProblem("existente", ramas)).toBe("Ya existe una rama con ese nombre.");
  });

  it("permite ramas válidas, incluso si coinciden con una remota", () => {
    expect(newBranchProblem("origin/remota", ramas)).toBeNull();
    expect(newBranchProblem("nueva/caracteristica", ramas)).toBeNull();
  });
});

describe("shortHash", () => {
  it("recorta a los primeros 7 caracteres", () => {
    expect(shortHash("e6a12b34567890abcdef")).toBe("e6a12b3");
    expect(shortHash("1234567")).toBe("1234567");
    expect(shortHash("abc")).toBe("abc");
  });
});
