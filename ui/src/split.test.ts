import { describe, expect, it } from "vitest";
import {
  closeLeaf,
  leafShowing,
  leavesOf,
  openSplit,
  parseSplit,
  pruneConversations,
  setSplitRatio,
  showIn,
  type SplitNode,
} from "./split";

const counter = () => {
  let n = 0;
  return () => `n${++n}`;
};
const shown = (node: SplitNode) => leavesOf(node).map((leaf) => leaf.conversation);

describe("dividir", () => {
  it("sin división, parte la ventana entre la que ves y la elegida, y enfoca la nueva", () => {
    const { root, focus } = openSplit(null, "a", "b", "right", null, counter());
    expect(root.type === "split" && root.dir).toBe("row");
    expect(shown(root)).toEqual(["a", "b"]);
    expect(leafShowing(root, "b")?.id).toBe(focus);
  });

  it("hacia abajo, en filas", () => {
    const { root } = openSplit(null, "a", "b", "down", null, counter());
    expect(root.type === "split" && root.dir).toBe("col");
  });

  it("con la división abierta, parte el panel enfocado y deja los demás", () => {
    const ids = counter();
    const first = openSplit(null, "a", "b", "right", null, ids);
    const second = openSplit(first.root, "b", "c", "down", first.focus, ids);
    expect(shown(second.root)).toEqual(["a", "b", "c"]);
    // «c» cuelga del panel de «b»: es una rama de filas dentro de la columna de la derecha.
    const right = second.root.type === "split" ? second.root.b : null;
    expect(right?.type === "split" && right.dir).toBe("col");
    expect(leafShowing(second.root, "c")?.id).toBe(second.focus);
  });

  it("una conversación que ya se ve no se repite: se enfoca su panel", () => {
    const ids = counter();
    const first = openSplit(null, "a", "b", "right", null, ids);
    const again = openSplit(first.root, "b", "a", "down", first.focus, ids);
    expect(again.root).toBe(first.root);
    expect(again.focus).toBe(leafShowing(first.root, "a")?.id);
  });

  it("un panel enfocado que ya no existe parte el primero", () => {
    const ids = counter();
    const first = openSplit(null, "a", "b", "right", null, ids);
    const next = openSplit(first.root, "a", "c", "right", "no-existe", ids);
    expect(shown(next.root)).toEqual(["a", "c", "b"]);
  });
});

describe("elegir en la barra lateral con la división abierta", () => {
  it("cambia la conversación del panel enfocado", () => {
    const { root, focus } = openSplit(null, "a", "b", "right", null, counter());
    const next = showIn(root, focus, "c");
    expect(shown(next.root)).toEqual(["a", "c"]);
    expect(next.focus).toBe(focus);
  });

  it("si ya se ve en otro panel, enfoca ese y no cambia nada", () => {
    const { root, focus } = openSplit(null, "a", "b", "right", null, counter());
    const next = showIn(root, focus, "a");
    expect(next.root).toBe(root);
    expect(next.focus).toBe(leafShowing(root, "a")?.id);
  });
});

describe("quitar un panel", () => {
  it("el vecino se queda el espacio", () => {
    const ids = counter();
    const first = openSplit(null, "a", "b", "right", null, ids);
    const second = openSplit(first.root, "b", "c", "down", first.focus, ids);
    const rest = closeLeaf(second.root, leafShowing(second.root, "b")?.id ?? "");
    expect(rest && shown(rest)).toEqual(["a", "c"]);
  });

  it("con un solo panel ya no hay división", () => {
    const { root } = openSplit(null, "a", "b", "right", null, counter());
    expect(closeLeaf(root, leafShowing(root, "b")?.id ?? "")).toBeNull();
  });
});

describe("conversaciones eliminadas", () => {
  it("se quitan sus paneles, y sin dos paneles ya no hay división", () => {
    const ids = counter();
    const first = openSplit(null, "a", "b", "right", null, ids);
    const second = openSplit(first.root, "b", "c", "right", first.focus, ids);
    const rest = pruneConversations(second.root, (id) => id !== "b");
    expect(rest && shown(rest)).toEqual(["a", "c"]);
    expect(pruneConversations(second.root, (id) => id === "a")).toBeNull();
  });
});

describe("tamaño", () => {
  it("se ajusta entre un 20 % y un 80 %", () => {
    const { root } = openSplit(null, "a", "b", "right", null, counter());
    const id = root.id;
    expect((setSplitRatio(root, id, 0.01) as { ratio: number }).ratio).toBe(0.2);
    expect((setSplitRatio(root, id, 0.99) as { ratio: number }).ratio).toBe(0.8);
    expect((setSplitRatio(root, id, 0.6) as { ratio: number }).ratio).toBe(0.6);
  });
});

describe("lo guardado", () => {
  it("vuelve igual, y lo roto o sin dividir se descarta", () => {
    const { root } = openSplit(null, "a", "b", "right", null, counter());
    expect(parseSplit(JSON.stringify(root))).toEqual(root);
    expect(parseSplit(null)).toBeNull();
    expect(parseSplit("{no es json")).toBeNull();
    expect(parseSplit(JSON.stringify({ type: "leaf", id: "x", conversation: "a" }))).toBeNull();
    expect(parseSplit(JSON.stringify({ type: "split", id: "s", dir: "diagonal", ratio: 0.5 }))).toBeNull();
    const repeated = { type: "split", id: "s", dir: "row", ratio: 0.5, a: { type: "leaf", id: "s", conversation: "a" }, b: { type: "leaf", id: "t", conversation: "b" } };
    expect(parseSplit(JSON.stringify(repeated))).toBeNull();
  });
});
