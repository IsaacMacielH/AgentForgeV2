import { describe, expect, it } from "vitest";
import type { TurnState } from "./generated/TurnState";
import { queuedPreview, queueHeld } from "./queue";

describe("queueHeld", () => {
  const states: [TurnState, boolean][] = [
    [{ state: "idle" }, true],
    [{ state: "running" }, false],
    [{ state: "queued", reason: "otra conversación usa la carpeta", can_use_worktree: true }, false],
    [{ state: "failed", kind: "other", message: "se cerró" }, true],
    [{ state: "cancelled" }, true],
    [{ state: "interrupted" }, true],
    [{ state: "waiting_decision" }, false],
  ];

  for (const [turn, held] of states) {
    it(`con el turno en ${turn.state} y mensajes en cola, ${held ? "está parada" : "no está parada"}`, () => {
      expect(queueHeld(turn, 2)).toBe(held);
    });
  }

  it("sin mensajes en cola nunca está parada", () => {
    for (const [turn] of states) expect(queueHeld(turn, 0)).toBe(false);
  });
});

describe("queuedPreview", () => {
  it("deja el texto en una sola línea", () => {
    expect(queuedPreview("hola\nque tal\r\n\n  todo bien  ")).toBe("hola que tal todo bien");
  });

  it("no corta un texto de 120 caracteres", () => {
    const text = "a".repeat(120);
    expect(queuedPreview(text)).toBe(text);
  });

  it("corta a 120 caracteres con puntos suspensivos", () => {
    const preview = queuedPreview("b".repeat(300));
    expect(preview).toHaveLength(120);
    expect(preview.endsWith("…")).toBe(true);
    expect(preview.slice(0, 119)).toBe("b".repeat(119));
  });
});
