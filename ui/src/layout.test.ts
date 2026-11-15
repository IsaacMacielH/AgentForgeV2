import { describe, expect, it } from "vitest";
import {
  allPanels,
  closePanel,
  defaultLayout,
  type Layout,
  movePanel,
  openBeside,
  type Panel,
  parseLayout,
  placePanel,
  setActive,
  setRatio,
} from "./layout";

const terminal = (id: string): Panel => ({ id, kind: "terminal", terminal: `t-${id}` });
const ids = (node: Layout) => allPanels(node).map((panel) => panel.id);

describe("el árbol de paneles", () => {
  it("abre al lado del chat, y lo siguiente en esa misma hoja", () => {
    const one = openBeside(defaultLayout(), terminal("a"));
    expect(one.type).toBe("split");
    expect(ids(one)).toEqual(["chat", "a"]);
    const two = openBeside(one, terminal("b"));
    expect(two.type).toBe("split");
    if (two.type === "split" && two.b.type === "leaf") {
      expect(two.b.panels.map((panel) => panel.id)).toEqual(["a", "b"]);
      expect(two.b.active).toBe("b");
    }
  });

  it("el chat no se cierra y lo vacío desaparece", () => {
    const one = openBeside(defaultLayout(), terminal("a"));
    expect(ids(closePanel(one, "chat"))).toEqual(["chat", "a"]);
    const closed = closePanel(one, "a");
    expect(closed.type).toBe("leaf");
    expect(ids(closed)).toEqual(["chat"]);
  });

  it("cerrar la pestaña activa activa otra", () => {
    const stacked = placePanel(placePanel(defaultLayout(), terminal("a"), "principal", "center"), terminal("b"), "principal", "center");
    const after = closePanel(stacked, "b");
    expect(after.type === "leaf" && after.active).toBe("chat");
  });

  it("mover a un borde divide, y al centro apila", () => {
    const start = placePanel(defaultLayout(), terminal("a"), "principal", "center");
    const moved = movePanel(start, "a", "principal", "bottom");
    expect(moved.type === "split" && moved.dir).toBe("col");
    if (moved.type !== "split" || moved.a.type !== "leaf") throw new Error("no dividió");
    const back = movePanel(moved, "a", moved.a.id, "center");
    expect(back.type).toBe("leaf");
    expect(ids(back)).toEqual(["chat", "a"]);
  });

  it("moverlo sobre sí mismo no cambia nada", () => {
    const one = openBeside(defaultLayout(), terminal("a"));
    if (one.type !== "split" || one.b.type !== "leaf") throw new Error("no dividió");
    expect(movePanel(one, "a", one.b.id, "left")).toBe(one);
    expect(movePanel(one, "a", one.b.id, "center")).toBe(one);
    expect(movePanel(one, "no-existe", one.b.id, "left")).toBe(one);
  });

  it("el tamaño tiene límites y activar cambia la pestaña", () => {
    const one = openBeside(defaultLayout(), terminal("a"));
    if (one.type !== "split") throw new Error("no dividió");
    const small = setRatio(one, one.id, 0.01);
    expect(small.type === "split" && small.ratio).toBe(0.25);
    const stacked = placePanel(defaultLayout(), terminal("a"), "principal", "center");
    const active = setActive(stacked, "chat");
    expect(active.type === "leaf" && active.active).toBe("chat");
  });
});

describe("leer lo guardado", () => {
  it("un diseño válido vuelve igual", () => {
    const one = openBeside(defaultLayout(), terminal("a"));
    expect(parseLayout(JSON.stringify(one))).toEqual(one);
  });

  it("el panel del proyecto se conserva", () => {
    const one = openBeside(defaultLayout(), { id: "k", kind: "knowledge" });
    expect(parseLayout(JSON.stringify(one))).toEqual(one);
  });

  it("el panel de git se conserva", () => {
    const one = openBeside(defaultLayout(), { id: "g", kind: "git" });
    expect(parseLayout(JSON.stringify(one))).toEqual(one);
  });

  it("lo que no se entiende no rompe la ventana", () => {
    for (const text of [
      null,
      "",
      "no es json",
      "[]",
      "{}",
      '{"type":"leaf","id":"x","panels":[],"active":"y"}',
      '{"type":"leaf","id":"x","panels":[{"id":"z","kind":"raro"}],"active":"z"}',
      // Sin chat.
      '{"type":"leaf","id":"x","panels":[{"id":"z","kind":"diff"}],"active":"z"}',
      // Dos veces el mismo.
      '{"type":"leaf","id":"x","panels":[{"id":"chat","kind":"chat"},{"id":"chat","kind":"chat"}],"active":"chat"}',
    ]) {
      expect(parseLayout(text)).toEqual(defaultLayout());
    }
  });

  it("una rama rota se descarta sin perder la otra", () => {
    const text = JSON.stringify({
      type: "split",
      id: "s",
      dir: "row",
      ratio: 9,
      a: defaultLayout(),
      b: { type: "leaf", id: "r", panels: [] },
    });
    expect(ids(parseLayout(text))).toEqual(["chat"]);
  });

  it("una pestaña activa que no existe se corrige", () => {
    const text = '{"type":"leaf","id":"x","panels":[{"id":"chat","kind":"chat"}],"active":"otra"}';
    const layout = parseLayout(text);
    expect(layout.type === "leaf" && layout.active).toBe("chat");
  });
});
