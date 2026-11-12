import { describe, expect, it } from "vitest";
import { trapTab } from "./focus";
import { fold, moveIndex, typeahead } from "./keys";
import { place, transformOrigin } from "./position";
import { emptyToasts, TOAST_DURATION, TOAST_LIMIT, toastReducer } from "./toasts";

describe("teclado de las listas", () => {
  const none = [false, false, false, false];

  it("las flechas avanzan y dan la vuelta", () => {
    expect(moveIndex(none, 0, "ArrowDown")).toBe(1);
    expect(moveIndex(none, 3, "ArrowDown")).toBe(0);
    expect(moveIndex(none, 0, "ArrowUp")).toBe(3);
    expect(moveIndex(none, -1, "ArrowDown")).toBe(0);
    expect(moveIndex(none, -1, "ArrowUp")).toBe(3);
  });

  it("saltan las filas deshabilitadas, también con Inicio y Fin", () => {
    const disabled = [true, false, true, false];
    expect(moveIndex(disabled, 1, "ArrowDown")).toBe(3);
    expect(moveIndex(disabled, 3, "ArrowDown")).toBe(1);
    expect(moveIndex(disabled, 1, "Home")).toBe(1);
    expect(moveIndex([false, false, true], 0, "End")).toBe(1);
  });

  it("en horizontal mandan izquierda y derecha, y lo demás no mueve", () => {
    expect(moveIndex(none, 1, "ArrowRight", "horizontal")).toBe(2);
    expect(moveIndex(none, 1, "ArrowDown", "horizontal")).toBeNull();
    expect(moveIndex(none, 1, "a")).toBeNull();
    expect(moveIndex([true, true], 0, "ArrowDown")).toBeNull();
    expect(moveIndex([], 0, "ArrowDown")).toBeNull();
  });

  it("escribir lleva a la fila que empieza por eso, sin acentos ni mayúsculas", () => {
    const labels = ["Renombrar", "Fijar", "Archivar", "Árbol", "Eliminar"];
    const enabled = labels.map(() => false);
    expect(typeahead(labels, enabled, 0, "f")).toBe(1);
    expect(typeahead(labels, enabled, 0, "arb")).toBe(3);
    expect(typeahead(labels, enabled, 0, "ELI")).toBe(4);
    expect(typeahead(labels, enabled, 0, "z")).toBeNull();
    expect(fold("Árbol")).toBe("arbol");
  });

  it("repetir la letra pasa por las que empiezan por ella, y salta las deshabilitadas", () => {
    const labels = ["Ana", "Alba", "Berta", "Abel"];
    expect(typeahead(labels, [false, false, false, false], 0, "a")).toBe(1);
    expect(typeahead(labels, [false, false, false, false], 1, "aa")).toBe(3);
    expect(typeahead(labels, [false, true, false, false], 0, "a")).toBe(3);
  });
});

describe("posición de lo que flota", () => {
  const viewport = { width: 1000, height: 800 };
  const anchor = { x: 100, y: 100, width: 80, height: 28 };

  it("abre debajo y alineado al principio si cabe", () => {
    expect(place(anchor, { width: 200, height: 300 }, viewport)).toEqual({ x: 100, y: 132, side: "bottom", maxHeight: 660 });
  });

  it("se da la vuelta si no cabe y del otro lado hay más sitio", () => {
    const low = { ...anchor, y: 700 };
    const spot = place(low, { width: 200, height: 300 }, viewport);
    expect(spot.side).toBe("top");
    expect(spot.y).toBe(700 - 4 - 300);
  });

  it("se queda dentro de la ventana con 8 px de margen", () => {
    const right = { ...anchor, x: 950 };
    expect(place(right, { width: 200, height: 100 }, viewport).x).toBe(1000 - 200 - 8);
    expect(place(anchor, { width: 200, height: 100 }, viewport, { align: "end" }).x).toBe(8);
  });

  it("los submenús abren a la derecha y, sin sitio, a la izquierda", () => {
    const row = { x: 700, y: 200, width: 200, height: 27 };
    expect(place(row, { width: 210, height: 100 }, viewport, { side: "right", offset: 4 }).side).toBe("left");
    expect(place({ ...row, x: 200 }, { width: 210, height: 100 }, viewport, { side: "right" }).x).toBe(404);
  });

  it("centrado, como un tooltip", () => {
    expect(place(anchor, { width: 100, height: 24 }, viewport, { align: "center" }).x).toBe(90);
  });
});

describe("foco atrapado", () => {
  it("Tab da la vuelta en los extremos", () => {
    expect(trapTab(3, 2, false)).toBe(0);
    expect(trapTab(3, 0, true)).toBe(2);
    expect(trapTab(3, 1, false)).toBe(2);
  });

  it("desde fuera entra por el primero o por el último", () => {
    expect(trapTab(3, -1, false)).toBe(0);
    expect(trapTab(3, -1, true)).toBe(2);
    expect(trapTab(0, 0, false)).toBeNull();
  });
});

describe("pila de avisos", () => {
  it("añade con valores por defecto y quita por id", () => {
    let state = toastReducer(emptyToasts, { type: "add", toast: { title: "Copiado" } });
    expect(state.toasts).toEqual([{ id: 1, title: "Copiado", tone: "neutral", duration: TOAST_DURATION }]);
    state = toastReducer(state, { type: "add", toast: { title: "Fijo", duration: null, tone: "error" } });
    expect(state.toasts[1]).toMatchObject({ id: 2, duration: null, tone: "error" });
    // Cerrar empieza la salida; quitarlo llega después.
    state = toastReducer(state, { type: "dismiss", id: 1 });
    expect(state.toasts.map((toast) => [toast.id, toast.leaving === true])).toEqual([
      [1, true],
      [2, false],
    ]);
    state = toastReducer(state, { type: "remove", id: 1 });
    expect(state.toasts.map((toast) => toast.id)).toEqual([2]);
  });

  it("no pasa del límite: sale el más viejo", () => {
    let state = emptyToasts;
    for (let i = 0; i < TOAST_LIMIT + 2; i++) state = toastReducer(state, { type: "add", toast: { title: String(i) } });
    const shown = state.toasts.filter((toast) => !toast.leaving);
    expect(shown).toHaveLength(TOAST_LIMIT);
    expect(shown[0].title).toBe("2");
    expect(state.toasts.filter((toast) => toast.leaving).map((toast) => toast.title)).toEqual(["0", "1"]);
  });
});

describe("origen de lo que flota", () => {
  const anchor = { x: 100, y: 100, width: 40, height: 20 };
  it("crece desde el borde que mira al disparador, a la altura de su centro", () => {
    const size = { width: 200, height: 120 };
    expect(transformOrigin(anchor, { x: 100, y: 124, side: "bottom" }, size)).toBe("20px 0px");
    expect(transformOrigin(anchor, { x: 90, y: -24, side: "top" }, size)).toBe("30px 100%");
    expect(transformOrigin(anchor, { x: 144, y: 90, side: "right" }, size)).toBe("0px 20px");
    expect(transformOrigin(anchor, { x: -104, y: 100, side: "left" }, size)).toBe("100% 10px");
  });
  it("no se sale de lo que flota", () => {
    expect(transformOrigin(anchor, { x: 400, y: 124, side: "bottom" }, { width: 100, height: 50 })).toBe("0px 0px");
  });
});
