import { describe, expect, it } from "vitest";
import type { Row } from "./rows";
import { currentTurn, duration, foldTurns, turnKeys } from "./turns";

const user = (key: string, at = 1000): Row => ({ kind: "user", key, text: key, files: [], at, messageId: key });
const text = (key: string, end?: Row["end"]): Row => ({ kind: "text", key, text: key, end, messageId: key });
const activity = (key: string, end?: Row["end"]): Row => ({ kind: "activity", key, parts: [], summary: "razonó", end, messageId: key });
const none = { open: new Set<string>(), running: false, ends: new Map<string, number>() };

describe("duración", () => {
  it("en segundos, minutos u horas", () => {
    expect(duration(24_000)).toBe("24 s");
    expect(duration(200)).toBe("1 s");
    expect(duration(185_000)).toBe("3 min 5 s");
    expect(duration(120_000)).toBe("2 min");
    expect(duration(3_720_000)).toBe("1 h 2 min");
  });
});

describe("turnos", () => {
  it("cada turno empieza en un mensaje del usuario", () => {
    expect(turnKeys([text("a"), user("u1"), text("b"), user("u2")])).toEqual(["inicio", "u1", "u1", "u2"]);
  });

  it("un turno terminado pliega su actividad bajo «Trabajó»", () => {
    const rows = [user("u1"), activity("a1"), text("t1", { at: 1, text: "t1" })];
    const shown = foldTurns(rows, none);
    expect(shown.map((row) => row.key)).toEqual(["u1", "u1:trabajo", "t1"]);
    expect(shown[1]).toMatchObject({ kind: "worked", open: false, label: "Trabajó: razonó" });
  });

  it("desplegado, la actividad vuelve a su sitio", () => {
    const rows = [user("u1"), activity("a1"), text("t1")];
    const shown = foldTurns(rows, { ...none, open: new Set(["u1"]) });
    expect(shown.map((row) => row.key)).toEqual(["u1", "u1:trabajo", "a1", "t1"]);
  });

  it("con los pasos a la vista, salen desplegados, y `open` dice cuáles se plegaron", () => {
    const rows = [user("u1"), activity("a1"), text("t1"), user("u2"), activity("a2"), text("t2")];
    const shown = foldTurns(rows, { ...none, expandAll: true, open: new Set(["u2"]) });
    expect(shown.map((row) => row.key)).toEqual(["u1", "u1:trabajo", "a1", "t1", "u2", "u2:trabajo", "t2"]);
  });

  it("con la hora de fin, dice cuánto trabajó", () => {
    const rows = [user("u1", 1000), activity("a1"), text("t1")];
    const shown = foldTurns(rows, { ...none, ends: new Map([["u1", 25_000]]) });
    expect(shown[1]).toMatchObject({ label: "Trabajó durante 24 s" });
  });

  it("el turno en curso se ve entero, y uno sin actividad no lleva fila", () => {
    const rows = [user("u1"), text("t1"), user("u2"), activity("a2")];
    const shown = foldTurns(rows, { ...none, running: true });
    expect(shown.map((row) => row.key)).toEqual(["u1", "t1", "u2", "a2"]);
  });

  it("el pie de una respuesta que acaba en actividad pasa a la última fila que se ve", () => {
    const end = { at: 5, text: "t1" };
    const rows = [user("u1"), text("t1"), activity("a1", end)];
    const shown = foldTurns(rows, none);
    expect(shown.map((row) => row.key)).toEqual(["u1", "u1:trabajo", "t1"]);
    expect(shown[2].end).toEqual(end);
  });
});

describe("turno a la vista", () => {
  it("el último que empieza por encima de la línea", () => {
    const starts = [
      { turn: "u1", start: 0 },
      { turn: "u2", start: 400 },
      { turn: "u3", start: 900 },
    ];
    expect(currentTurn(starts, 0)).toBe("u1");
    expect(currentTurn(starts, 500)).toBe("u2");
    expect(currentTurn(starts, 2000)).toBe("u3");
    expect(currentTurn([], 10)).toBeNull();
  });
});
