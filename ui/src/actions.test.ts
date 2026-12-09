import { describe, expect, it } from "vitest";
import { actionProblem, removeAction, runningAction, upsertAction } from "./actions";
import type { AccionProyecto } from "./generated/AccionProyecto";
import type { TerminalInfo } from "./generated/TerminalInfo";

const terminal = (id: string, extra: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id,
  espacio: "e1",
  titulo: "Servidor",
  kind: { tipo: "shell" },
  state: { estado: "running" },
  aviso: null,
  accion: "a-1",
  orden_sugerida: null,
  ...extra,
});

const accion = (id: string, nombre = "Servidor", comando = "npm run dev"): AccionProyecto => ({
  id,
  nombre,
  comando,
  abrir_url: false,
});

describe("runningAction", () => {
  it("encuentra la terminal en marcha de esa acción en ese proyecto", () => {
    const list = [terminal("t1"), terminal("t2", { accion: "a-2" })];
    expect(runningAction(list, "e1", "a-2")?.id).toBe("t2");
  });

  it("ignora las terminadas", () => {
    const list = [terminal("t1", { state: { estado: "exited", code: 0 } })];
    expect(runningAction(list, "e1", "a-1")).toBeUndefined();
  });

  it("ignora las de otro proyecto y las que no son de una acción", () => {
    const list = [terminal("t1", { espacio: "e2" }), terminal("t2", { accion: null })];
    expect(runningAction(list, "e1", "a-1")).toBeUndefined();
  });
});

describe("actionProblem", () => {
  it("acepta una acción con nombre y comando", () => {
    expect(actionProblem({ nombre: "Servidor", comando: "npm run dev" })).toBeNull();
    expect(actionProblem({ nombre: "a".repeat(40), comando: "x".repeat(2000) })).toBeNull();
  });

  it("pide un nombre", () => {
    expect(actionProblem({ nombre: "  ", comando: "npm run dev" })).not.toBeNull();
  });

  it("rechaza un nombre de más de 40 caracteres", () => {
    expect(actionProblem({ nombre: "a".repeat(41), comando: "npm run dev" })).not.toBeNull();
  });

  it("pide un comando", () => {
    expect(actionProblem({ nombre: "Servidor", comando: " " })).not.toBeNull();
  });

  it("rechaza un comando de más de 2000 caracteres", () => {
    expect(actionProblem({ nombre: "Servidor", comando: "x".repeat(2001) })).not.toBeNull();
  });

  it("rechaza un comando con salto de línea", () => {
    expect(actionProblem({ nombre: "Servidor", comando: "npm i\nnpm run dev" })).not.toBeNull();
    expect(actionProblem({ nombre: "Servidor", comando: "npm i\rnpm run dev" })).not.toBeNull();
  });
});

describe("upsertAction", () => {
  it("añade al final una acción nueva", () => {
    const list = [accion("a-1")];
    const next = upsertAction(list, accion("", "Tests", "npm test"));
    expect(next.map((known) => known.nombre)).toEqual(["Servidor", "Tests"]);
    expect(list).toHaveLength(1);
  });

  it("sustituye la del mismo id sin moverla", () => {
    const list = [accion("a-1"), accion("a-2", "Tests", "npm test")];
    const next = upsertAction(list, accion("a-1", "Dev", "npm run dev -- --open"));
    expect(next.map((known) => known.nombre)).toEqual(["Dev", "Tests"]);
    expect(next[0]?.comando).toBe("npm run dev -- --open");
  });
});

describe("removeAction", () => {
  it("quita la acción de ese id", () => {
    const list = [accion("a-1"), accion("a-2", "Tests", "npm test")];
    expect(removeAction(list, "a-1").map((known) => known.id)).toEqual(["a-2"]);
    expect(removeAction(list, "a-9")).toHaveLength(2);
  });
});
