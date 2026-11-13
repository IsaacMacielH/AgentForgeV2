import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComposerInsert, insertIntoComposer, mergeText, onComposerInsert } from "./composerBus";
import { loadDraft } from "./drafts";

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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mergeText", () => {
  it("con el campo vacío, queda solo lo insertado", () => {
    expect(mergeText("", "hola")).toBe("hola");
    expect(mergeText("  \n", "hola")).toBe("hola");
  });

  it("con texto, lo separa con una línea en blanco", () => {
    expect(mergeText("antes", "después")).toBe("antes\n\ndespués");
    expect(mergeText("antes\n", "después")).toBe("antes\n\ndespués");
  });
});

describe("insertIntoComposer", () => {
  it("llega solo al compositor suscrito de esa conversación", () => {
    const a: ComposerInsert[] = [];
    const b: ComposerInsert[] = [];
    const stopA = onComposerInsert("a", (insert) => a.push(insert));
    const stopB = onComposerInsert("b", (insert) => b.push(insert));
    insertIntoComposer({ conversation: "a", text: "para a", attachments: ["C:\\x.png"] });
    expect(a).toEqual([{ conversation: "a", text: "para a", attachments: ["C:\\x.png"] }]);
    expect(b).toEqual([]);
    stopA();
    stopB();
  });

  it("deja de llegar al cancelar la suscripción", async () => {
    const received: ComposerInsert[] = [];
    const stop = onComposerInsert("c", (insert) => received.push(insert));
    insertIntoComposer({ conversation: "c", text: "uno" });
    stop();
    insertIntoComposer({ conversation: "c", text: "dos" });
    expect(received.map((insert) => insert.text)).toEqual(["uno"]);
    // Sin nadie suscrito, va al borrador de la conversación.
    await vi.waitFor(() => expect(loadDraft("c")).toBe("dos"));
  });

  it("sin compositor, se suma al borrador que había", async () => {
    store["af.borrador.d"] = "lo que había";
    insertIntoComposer({ conversation: "d", text: "lo nuevo" });
    await vi.waitFor(() => expect(loadDraft("d")).toBe("lo que había\n\nlo nuevo"));
  });
});
