import { describe, expect, it } from "vitest";
import { back, current, emptyHistory, forward, visit } from "./history";

const all = () => true;

describe("historial de atrás y adelante", () => {
  it("vuelve y avanza por lo que se miró", () => {
    let history = visit(visit(visit(emptyHistory, "a"), "b"), "c");
    history = back(history, all) ?? history;
    expect(current(history)).toBe("b");
    history = back(history, all) ?? history;
    expect(current(history)).toBe("a");
    expect(back(history, all)).toBeNull();
    history = forward(history, all) ?? history;
    expect(current(history)).toBe("b");
  });

  it("mirar otra desde el medio descarta lo de delante", () => {
    let history = visit(visit(visit(emptyHistory, "a"), "b"), "c");
    history = back(history, all) ?? history;
    history = visit(history, "d");
    expect(history.entries).toEqual(["a", "b", "d"]);
    expect(forward(history, all)).toBeNull();
  });

  it("repetir la actual no añade nada", () => {
    const history = visit(visit(emptyHistory, "a"), "a");
    expect(history.entries).toEqual(["a"]);
  });

  it("salta las conversaciones que ya no existen", () => {
    const history = visit(visit(visit(emptyHistory, "a"), "borrada"), "c");
    const exists = (id: string) => id !== "borrada";
    expect(current(back(history, exists) ?? history)).toBe("a");
    expect(back(visit(emptyHistory, "a"), exists)).toBeNull();
  });

  it("no crece sin límite", () => {
    let history = emptyHistory;
    for (let i = 0; i < 150; i++) history = visit(history, String(i));
    expect(history.entries).toHaveLength(100);
    expect(current(history)).toBe("149");
  });
});
