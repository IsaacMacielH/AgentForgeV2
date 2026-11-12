import { describe, expect, it } from "vitest";
import { type Chord, chordLabel, GROUPS, matches, SHORTCUTS, shortcutLabel, shortcutsFor } from "./shortcuts";

const key = (key: string, mods: Partial<{ ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; code: string }> = {}) => ({
  key,
  code: mods.code ?? "",
  ctrlKey: mods.ctrl ?? false,
  altKey: mods.alt ?? false,
  shiftKey: mods.shift ?? false,
  metaKey: mods.meta ?? false,
});
const ids = (event: ReturnType<typeof key>) => shortcutsFor(event).map((entry) => entry.id);

describe("registro de atajos", () => {
  it("cada atajo tiene grupo, nombre y al menos una combinación, y ninguna se repite", () => {
    const seen = new Set<string>();
    for (const entry of SHORTCUTS) {
      expect(GROUPS).toContain(entry.group);
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.chords.length).toBeGreaterThan(0);
      for (const chord of entry.chords as readonly Chord[]) {
        const label = chordLabel(chord);
        expect(seen.has(label), label).toBe(false);
        seen.add(label);
      }
    }
  });

  it("se leen en español", () => {
    expect(shortcutLabel("commands")).toBe("Ctrl + Mayús + P");
    expect(shortcutLabel("back")).toBe("Alt + ←");
    expect(shortcutLabel("archive")).toBe("Ctrl + Alt + A");
    expect(shortcutLabel("pin")).toBe("Alt + Mayús + P");
    expect(shortcutLabel("settings")).toBe("Ctrl + ,");
    expect(shortcutLabel("terminal")).toBe("Ctrl + J");
    expect(shortcutLabel("next-attention")).toBe("Ctrl + Mayús + J");
    expect(chordLabel({ key: "`", code: "Backquote", ctrl: true }, "º")).toBe("Ctrl + º");
  });
});

describe("qué tecla pide qué", () => {
  it("las letras piden sus modificadores exactos", () => {
    expect(ids(key("p", { ctrl: true }))).toEqual(["search-files"]);
    expect(ids(key("P", { ctrl: true, shift: true }))).toEqual(["commands"]);
    expect(ids(key("P", { alt: true, shift: true }))).toEqual(["pin"]);
    expect(ids(key("k", { ctrl: true, alt: true }))).toEqual([]);
    expect(ids(key("k", { ctrl: true, meta: true }))).toEqual([]);
    expect(ids(key("b"))).toEqual([]);
  });

  it("un símbolo vale con Mayús o con AltGr, como en un teclado español", () => {
    // «/» es Mayús + 7, «?» es Mayús + ', y «[» es AltGr (Ctrl + Alt) + `.
    expect(ids(key("/", { ctrl: true, shift: true }))).toEqual(["model-picker"]);
    expect(ids(key("?", { ctrl: true, shift: true }))).toEqual(["shortcuts"]);
    expect(ids(key(";", { ctrl: true, shift: true }))).toEqual(["project-picker"]);
    expect(ids(key("[", { ctrl: true, alt: true }))).toEqual(["back"]);
    expect(ids(key("]", { ctrl: true }))).toEqual(["forward"]);
  });

  it("la terminal es la tecla física de «`», sea cual sea su carácter", () => {
    expect(ids(key("º", { ctrl: true, code: "Backquote" }))).toEqual(["terminal"]);
    expect(ids(key("j", { ctrl: true }))).toEqual(["terminal"]);
    expect(ids(key("J", { ctrl: true, shift: true }))).toEqual(["next-attention"]);
    expect(ids(key("Dead", { ctrl: true, code: "Backquote" }))).toEqual(["terminal"]);
    expect(ids(key("`", { ctrl: true, code: "BracketLeft" }))).toEqual([]);
  });

  it("las flechas, con Alt y nada más", () => {
    expect(ids(key("ArrowUp", { alt: true }))).toEqual(["previous-conversation"]);
    expect(ids(key("ArrowDown", { alt: true }))).toEqual(["next-conversation"]);
    expect(ids(key("ArrowLeft", { alt: true, shift: true }))).toEqual([]);
    expect(matches({ key: "ArrowLeft", alt: true }, key("ArrowLeft", { alt: true }))).toBe(true);
  });
});
