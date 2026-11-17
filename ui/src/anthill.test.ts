import { describe, expect, it } from "vitest";
import type { ModeloWorker } from "./generated/ModeloWorker";
import { makeDefault, modeLabel, modelKey, sameModel, stripAnthill, toggleModel } from "./anthill";

const modelo = (agente: string, modelo: string | null = null): ModeloWorker => ({
  agente,
  modelo,
  esfuerzo: null,
});

describe("los modelos de worker de un hormiguero", () => {
  it("se escriben como en el núcleo, agente:modelo o solo el agente", () => {
    expect(modelKey(modelo("claude", "sonnet"))).toBe("claude:sonnet");
    expect(modelKey(modelo("codex"))).toBe("codex");
  });

  it("un modelo con barra y dos puntos se conserva entero", () => {
    expect(modelKey(modelo("openrouter", "provider/model:free"))).toBe("openrouter:provider/model:free");
    expect(sameModel(modelo("openrouter", "provider/model:free"), modelo("openrouter", "provider/model:free"))).toBe(
      true,
    );
    expect(sameModel(modelo("openrouter", "provider/model:free"), modelo("openrouter", "provider/model"))).toBe(false);
  });

  it("la misma CLI con otro modelo no es el mismo", () => {
    expect(sameModel(modelo("claude", "sonnet"), modelo("claude", "opus"))).toBe(false);
    expect(sameModel(modelo("claude"), modelo("codex"))).toBe(false);
    expect(sameModel(modelo("claude", "sonnet"), modelo("claude", "sonnet"))).toBe(true);
  });

  it("marcar añade al final y desmarcar quita", () => {
    const lista = [modelo("claude", "sonnet")];
    expect(toggleModel(lista, modelo("codex"))).toEqual([modelo("claude", "sonnet"), modelo("codex")]);
    expect(toggleModel(lista, modelo("claude", "sonnet"))).toEqual([]);
  });

  it("usar por defecto lo pone el primero, esté o no en la lista", () => {
    const lista = [modelo("claude", "sonnet"), modelo("codex"), modelo("claude", "opus")];
    expect(makeDefault(lista, modelo("claude", "opus"))).toEqual([
      modelo("claude", "opus"),
      modelo("claude", "sonnet"),
      modelo("codex"),
    ]);
    expect(makeDefault(lista, modelo("claude", "haiku"))[0]).toEqual(modelo("claude", "haiku"));
  });

  it("el botón dice la forma y lo que lleva", () => {
    expect(modeLabel("directo", 3, 2)).toBe("Directo");
    expect(modeLabel("orquestar", 3, 2)).toBe("Orquestar · 3 roles");
    expect(modeLabel("orquestar", 1, 0)).toBe("Orquestar · 1 rol");
    expect(modeLabel("anthill", 3, 2)).toBe("Anthill · 2 modelos");
    expect(modeLabel("anthill", 3, 1)).toBe("Anthill · 1 modelo");
  });

  it("la orden /anthill devuelve la tarea sin el prefijo", () => {
    expect(stripAnthill("/anthill haz x")).toBe("haz x");
    expect(stripAnthill("/anthill\nhaz x")).toBe("haz x");
    expect(stripAnthill("/anthill")).toBe("");
  });

  it("/anthillx y lo que no empieza por la orden no lo son", () => {
    expect(stripAnthill("/anthillx haz x")).toBeNull();
    expect(stripAnthill("haz /anthill x")).toBeNull();
    expect(stripAnthill("/otro haz x")).toBeNull();
  });
});
