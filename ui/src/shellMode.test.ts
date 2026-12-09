import { describe, expect, it } from "vitest";
import type { TerminalInfo } from "./generated/TerminalInfo";
import { inShellMode, shellCommand, shellTerminal } from "./shellMode";

describe("shellCommand", () => {
  it("extrae el comando de !ls", () => {
    expect(shellCommand("!ls")).toBe("ls");
  });

  it("recorta los espacios alrededor del comando", () => {
    expect(shellCommand("! git status ")).toBe("git status");
  });

  it("devuelve null con ! solo", () => {
    expect(shellCommand("!")).toBeNull();
    expect(shellCommand("!   ")).toBeNull();
  });

  it("devuelve null si no empieza por !", () => {
    expect(shellCommand("hola !ls")).toBeNull();
    expect(shellCommand("ls")).toBeNull();
    expect(shellCommand("")).toBeNull();
  });

  it("devuelve null si tiene más de una línea", () => {
    expect(shellCommand("!a\nb")).toBeNull();
    expect(shellCommand("!a\r\nb")).toBeNull();
  });
});

describe("inShellMode", () => {
  it("detecta modo shell cuando empieza por !", () => {
    expect(inShellMode("!")).toBe(true);
    expect(inShellMode("! ")).toBe(true);
    expect(inShellMode("!ls")).toBe(true);
    expect(inShellMode("! git status")).toBe(true);
  });

  it("devuelve false si no empieza por !", () => {
    expect(inShellMode("")).toBe(false);
    expect(inShellMode("hola")).toBe(false);
    expect(inShellMode("hola !ls")).toBe(false);
  });

  it("devuelve false si tiene más de una línea", () => {
    expect(inShellMode("!a\nb")).toBe(false);
    expect(inShellMode("!a\r\nb")).toBe(false);
  });
});

describe("shellTerminal", () => {
  function makeTerminal(overrides: Partial<TerminalInfo> = {}): TerminalInfo {
    return {
      id: "term-1",
      espacio: "esp-1",
      titulo: "Terminal",
      kind: { tipo: "shell" },
      state: { estado: "running" },
      aviso: null,
      accion: null,
      orden_sugerida: null,
      ...overrides,
    };
  }

  it("devuelve la última terminal normal en marcha del proyecto", () => {
    const t1 = makeTerminal({ id: "t1", espacio: "esp-1" });
    const t2 = makeTerminal({ id: "t2", espacio: "esp-1" });
    expect(shellTerminal([t1, t2], "esp-1")).toBe(t2);
  });

  it("ignora terminales terminadas", () => {
    const t1 = makeTerminal({ id: "t1", espacio: "esp-1", state: { estado: "exited", code: 0 } });
    expect(shellTerminal([t1], "esp-1")).toBeUndefined();
  });

  it("ignora terminales de otro proyecto", () => {
    const t1 = makeTerminal({ id: "t1", espacio: "esp-otro" });
    expect(shellTerminal([t1], "esp-1")).toBeUndefined();
  });

  it("ignora terminales TUI", () => {
    const t1 = makeTerminal({
      id: "t1",
      espacio: "esp-1",
      kind: { tipo: "tui", conversation: "conv-1", provider: "claude", resumed: false },
    });
    expect(shellTerminal([t1], "esp-1")).toBeUndefined();
  });

  it("ignora terminales de una acción", () => {
    const t1 = makeTerminal({ id: "t1", espacio: "esp-1", accion: "build" });
    expect(shellTerminal([t1], "esp-1")).toBeUndefined();
  });

  it("elige la última válida entre varias con distintos estados", () => {
    const t1 = makeTerminal({ id: "t1", espacio: "esp-1" });
    const t2 = makeTerminal({ id: "t2", espacio: "esp-1", accion: "test" });
    const t3 = makeTerminal({ id: "t3", espacio: "esp-1" });
    const t4 = makeTerminal({ id: "t4", espacio: "esp-2" });
    const t5 = makeTerminal({ id: "t5", espacio: "esp-1", state: { estado: "exited", code: 1 } });
    expect(shellTerminal([t1, t2, t3, t4, t5], "esp-1")).toBe(t3);
  });

  it("devuelve undefined si la lista está vacía", () => {
    expect(shellTerminal([], "esp-1")).toBeUndefined();
  });
});
