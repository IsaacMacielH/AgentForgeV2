import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  caretOnFirstLine,
  caretOnLastLine,
  HISTORY_LIMIT,
  loadDraft,
  loadHistory,
  noRecall,
  pushSent,
  recallNewer,
  recallOlder,
  saveDraft,
  saveHistory,
} from "./drafts";

const store: Record<string, string> = {};

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("borradores", () => {
  it("guarda y lee el de cada conversación", () => {
    expect(loadDraft("c1")).toBe("");
    saveDraft("c1", "a medias");
    saveDraft("c2", "otra cosa");
    expect(loadDraft("c1")).toBe("a medias");
    expect(loadDraft("c2")).toBe("otra cosa");
    expect(loadDraft("c3")).toBe("");
  });

  it("un texto vacío o de espacios borra el borrador", () => {
    saveDraft("c1", "algo");
    saveDraft("c1", "");
    expect(localStorage.getItem("af.borrador.c1")).toBeNull();
    saveDraft("c1", "algo");
    saveDraft("c1", "   \n ");
    expect(loadDraft("c1")).toBe("");
  });

  it("sin almacenamiento no recuerda y no falla", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("sin almacenamiento");
      },
      setItem: () => {
        throw new Error("sin almacenamiento");
      },
      removeItem: () => {
        throw new Error("sin almacenamiento");
      },
    });
    expect(loadDraft("c1")).toBe("");
    expect(loadHistory()).toEqual([]);
    expect(() => saveDraft("c1", "algo")).not.toThrow();
    expect(() => saveHistory(["algo"])).not.toThrow();
  });
});

describe("historial", () => {
  it("se guarda y se lee, del más antiguo al más reciente", () => {
    expect(loadHistory()).toEqual([]);
    saveHistory(["uno", "dos", "tres"]);
    expect(loadHistory()).toEqual(["uno", "dos", "tres"]);
  });

  it("ignora lo que no entiende", () => {
    localStorage.setItem("af.historial", "{roto");
    expect(loadHistory()).toEqual([]);
    localStorage.setItem("af.historial", JSON.stringify({ a: 1 }));
    expect(loadHistory()).toEqual([]);
    localStorage.setItem("af.historial", JSON.stringify(["uno", 2, null, "dos"]));
    expect(loadHistory()).toEqual(["uno", "dos"]);
  });

  it("pushSent no guarda vacíos ni repite el último", () => {
    expect(pushSent([], "")).toEqual([]);
    expect(pushSent(["uno"], "  ")).toEqual(["uno"]);
    expect(pushSent(["uno"], "uno")).toEqual(["uno"]);
    expect(pushSent(["uno"], "dos")).toEqual(["uno", "dos"]);
    expect(pushSent(["uno"], "uno")).toEqual(["uno"]);
  });

  it("pushSent corta a HISTORY_LIMIT quitando los más antiguos", () => {
    let history = pushSent([], "mensaje 0");
    for (let i = 1; i < HISTORY_LIMIT + 5; i += 1) history = pushSent(history, `mensaje ${i}`);
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0]).toBe("mensaje 5");
    expect(history[history.length - 1]).toBe(`mensaje ${HISTORY_LIMIT + 4}`);
  });
});

describe("recorrido con las flechas", () => {
  const history = ["uno", "dos", "tres"];

  it("desde noRecall, ↑ devuelve el último y guarda lo escrito en stash", () => {
    const step = recallOlder(history, noRecall, "a medias");
    expect(step).toEqual({ recall: { index: 2, stash: "a medias" }, text: "tres" });
  });

  it("tres ↑ y tres ↓ vuelven a lo escrito, sin seguir recorriendo", () => {
    const first = recallOlder(history, noRecall, "a medias");
    expect(first).not.toBeNull();
    const second = recallOlder(history, first!.recall, "a medias");
    const third = recallOlder(history, second!.recall, "a medias");
    expect([second!.text, third!.text]).toEqual(["dos", "uno"]);
    expect(recallOlder(history, third!.recall, "a medias")).toBeNull();

    const back = recallNewer(history, third!.recall);
    const almost = recallNewer(history, back!.recall);
    const stashed = recallNewer(history, almost!.recall);
    expect([back!.text, almost!.text]).toEqual(["dos", "tres"]);
    expect(stashed).toEqual({ recall: noRecall, text: "a medias" });
    expect(stashed!.recall.index).toBeNull();
  });

  it("↓ sin estar recorriendo no hace nada", () => {
    expect(recallNewer(history, noRecall)).toBeNull();
  });

  it("sin historial, ↑ no hace nada", () => {
    expect(recallOlder([], noRecall, "a medias")).toBeNull();
  });
});

describe("dónde está el cursor", () => {
  it("una línea: ↑ y ↓ pueden recorrer con el cursor al principio y al final", () => {
    expect(caretOnFirstLine("hola", 0, 0)).toBe(true);
    expect(caretOnFirstLine("hola", 4, 4)).toBe(true);
    expect(caretOnLastLine("hola", 0, 0)).toBe(true);
    expect(caretOnLastLine("hola", 4, 4)).toBe(true);
    expect(caretOnFirstLine("", 0, 0)).toBe(true);
    expect(caretOnLastLine("", 0, 0)).toBe(true);
  });

  it("tres líneas: ↑ solo en la primera y ↓ solo en la última", () => {
    const value = "uno\ndos\ntres";
    expect(caretOnFirstLine(value, 2, 2)).toBe(true);
    expect(caretOnFirstLine(value, 5, 5)).toBe(false);
    expect(caretOnFirstLine(value, 11, 11)).toBe(false);
    expect(caretOnLastLine(value, 2, 2)).toBe(false);
    expect(caretOnLastLine(value, 5, 5)).toBe(false);
    expect(caretOnLastLine(value, 11, 11)).toBe(true);
  });

  it("con selección no recorren", () => {
    expect(caretOnFirstLine("hola", 0, 2)).toBe(false);
    expect(caretOnLastLine("hola", 2, 4)).toBe(false);
    expect(caretOnFirstLine("uno\ndos", 0, 3)).toBe(false);
    expect(caretOnLastLine("uno\ndos", 4, 7)).toBe(false);
  });
});
