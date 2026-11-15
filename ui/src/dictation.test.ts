import { describe, expect, it } from "vitest";
import {
  type DictationState,
  dictationLabel,
  isActive,
  mergeDictation,
} from "./dictation";

describe("dictation", () => {
  it("isActive covers all 8 states", () => {
    const states: Record<DictationState, boolean> = {
      idle: false,
      starting: true,
      listening: true,
      stopping: true,
      transcribing: true,
      complete: false,
      cancelled: false,
      error: false,
    };
    for (const [state, expected] of Object.entries(states) as [DictationState, boolean][]) {
      expect(isActive(state)).toBe(expected);
    }
  });

  it("dictationLabel covers all 8 states", () => {
    const labels: Record<DictationState, string> = {
      idle: "Dictar",
      starting: "Dictar",
      listening: "Escuchando",
      stopping: "Deteniendo",
      transcribing: "Transcribiendo",
      complete: "Dictar",
      cancelled: "Dictar",
      error: "Dictar",
    };
    for (const [state, expected] of Object.entries(labels) as [DictationState, string][]) {
      expect(dictationLabel(state)).toBe(expected);
    }
  });

  it("mergeDictation joins draft and dictation without duplicating spaces or losing content", () => {
    expect(mergeDictation("", "hola mundo")).toBe("hola mundo");
    expect(mergeDictation("hola", "")).toBe("hola");
    expect(mergeDictation("", "")).toBe("");
    expect(mergeDictation("hola", "mundo")).toBe("hola mundo");
    expect(mergeDictation("hola ", "mundo")).toBe("hola mundo");
    expect(mergeDictation("hola", " mundo")).toBe("hola mundo");
    expect(mergeDictation("hola ", " mundo")).toBe("hola mundo");
    expect(mergeDictation("primer párrafo.\n", "segundo")).toBe("primer párrafo.\n segundo");
    expect(mergeDictation("hola mundo ", " más texto")).toBe("hola mundo  más texto".replace("  ", " "));
  });
});
