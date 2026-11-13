import { describe, expect, it } from "vitest";
import { ACTION_LABEL, COMMAND_ADVICE, FAILURE_ACTION, commandProblem, lastUserText, turnProblem } from "./errors";

describe("qué hacer ante cada error", () => {
  it("cada código del protocolo tiene un consejo con su paso siguiente", () => {
    // Que estén todos lo asegura el tipo `Record<ErrorCode, string>`; aquí, que digan algo.
    for (const [code, advice] of Object.entries(COMMAND_ADVICE)) {
      expect(advice.length, code).toBeGreaterThan(20);
      expect(advice.endsWith("."), code).toBe(true);
    }
  });

  it("cada tipo de fallo de un turno tiene un botón con nombre", () => {
    for (const action of Object.values(FAILURE_ACTION)) {
      expect(ACTION_LABEL[action]).toBeTruthy();
    }
  });

  it("une la causa y el consejo sin punto doble", () => {
    expect(
      commandProblem({ type: "error", code: "invalid_folder", message: "no existe C:\\no." }),
    ).toEqual({
      text: "No existe C:\\no. Elige una carpeta que exista y en la que puedas escribir.",
    });
    expect(commandProblem({ type: "error", code: "provider_missing", message: "no se encontró Codex" })).toEqual({
      text: "No se encontró Codex. Instala la CLI o elige otro agente. En Ajustes, en Proveedores, ves cuáles hay.",
      action: "settings",
    });
    expect(commandProblem({ type: "done" })).toBeNull();
  });

  it("un turno fallido ofrece su botón; uno sin sesión, una terminal", () => {
    expect(turnProblem({ state: "failed", kind: "auth", message: "Sin sesión. Inicia sesión" }, "Claude")).toEqual({
      text: "Sin sesión. Inicia sesión",
      action: "terminal",
    });
    expect(turnProblem({ state: "failed", kind: "network", message: "x" }, "Claude")?.action).toBe("retry");
    expect(turnProblem({ state: "idle" }, "Claude")).toBeNull();
  });

  it("«Reintentar» reenvía el último mensaje del usuario", () => {
    const user = (texto: string, id: string) => ({
      id,
      parent_id: null,
      autor: { tipo: "usuario" as const },
      partes: [{ tipo: "text" as const, texto }],
      creado_ms: 1,
      uso: null,
    });
    const agent = {
      id: "a",
      parent_id: null,
      autor: { tipo: "agente" as const, proveedor: "claude", modelo: "" },
      partes: [{ tipo: "text" as const, texto: "respuesta" }],
      creado_ms: 2,
      uso: null,
    };
    expect(lastUserText([user("primero", "1"), user("segundo", "2"), agent])).toBe("segundo");
    expect(lastUserText([agent])).toBeNull();
    expect(lastUserText(undefined)).toBeNull();
  });
});
