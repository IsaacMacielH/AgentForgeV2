import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allPresets,
  findPreset,
  importedPresets,
  PRESETS,
  presetsFor,
  saveImportedPresets,
  type Preset,
} from "./presets";
import {
  applyTheme,
  contrast,
  DEFAULT_THEME,
  mix,
  parseTheme,
  presetPalette,
  presetVariables,
  primaryForeground,
  resolveMode,
} from "./theme";

/** Un <html> de mentira: sus `data-*` y las variables que se escriben en su estilo. */
function fakeRoot() {
  const vars = new Map<string, string>();
  return {
    dataset: {} as DOMStringMap,
    vars,
    style: {
      setProperty: (name: string, value: string | null) => void vars.set(name, value ?? ""),
      removeProperty: (name: string) => {
        vars.delete(name);
        return "";
      },
    },
  };
}

describe("applyTheme", () => {
  it("deja el oscuro predeterminado si no se elige nada, sin variables escritas", () => {
    const root = fakeRoot();
    expect(applyTheme(root)).toBe("dark");
    expect(root.dataset).toEqual({ theme: "dark", contrast: "normal" });
    expect(root.vars.size).toBe(0);
    expect(DEFAULT_THEME).toEqual({ mode: "dark", dark: "default", light: "default" });
  });

  it("con «Sistema» sigue a Windows, y cada modo usa su preset", () => {
    const root = fakeRoot();
    const choice = { mode: "system" as const, dark: "dracula", light: "one-light" };
    expect(applyTheme(root, choice, false)).toBe("light");
    expect(root.vars.get("--background")).toBe("#F5F5F5");
    expect(applyTheme(root, choice, true)).toBe("dark");
    expect(root.vars.get("--background")).toBe("#282A36");
    // Volver al predeterminado borra lo que escribió el preset.
    applyTheme(root, { ...choice, dark: "default" }, true);
    expect(root.vars.size).toBe(0);
  });

  it("resuelve el modo", () => {
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
  });
});

describe("guardado", () => {
  it("lee lo guardado y descarta lo que no existe", () => {
    expect(parseTheme(null)).toEqual(DEFAULT_THEME);
    expect(parseTheme("no es json")).toEqual(DEFAULT_THEME);
    expect(parseTheme('{"mode":"system","dark":"vesper","light":"no-existe"}')).toEqual({
      mode: "system",
      dark: "vesper",
      light: "default",
    });
  });
});

describe("presets importados", () => {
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

  it("un preset importado guardado se encuentra por su id", () => {
    const miTema: Preset = {
      id: "importado-mi-tema",
      label: "Mi tema",
      mode: "dark",
      background: "#101418",
      foreground: "#e6e6e6",
      primary: "#3b82f6",
    };
    saveImportedPresets([miTema]);
    expect(importedPresets()).toEqual([miTema]);
    expect(allPresets()).toContainEqual(miTema);
    const encontrado = findPreset("dark", "importado-mi-tema");
    expect(encontrado).toEqual(miTema);
  });

  it("uno borrado hace caer al predeterminado", () => {
    const miTema: Preset = {
      id: "importado-mi-tema",
      label: "Mi tema",
      mode: "dark",
      background: "#101418",
      foreground: "#e6e6e6",
      primary: "#3b82f6",
    };
    saveImportedPresets([miTema]);
    expect(findPreset("dark", "importado-mi-tema").id).toBe("importado-mi-tema");

    // Borrado de los importados
    saveImportedPresets([]);
    expect(findPreset("dark", "importado-mi-tema").id).toBe("default");
    expect(parseTheme('{"mode":"dark","dark":"importado-mi-tema","light":"default"}')).toEqual({
      mode: "dark",
      dark: "default",
      light: "default",
    });
  });
});

describe("derivación de un preset (tokens.md, 1.4)", () => {
  it("mezcla en sRGB como color-mix", () => {
    expect(mix("#ffffff", 50, "#000000")).toBe("#808080");
    expect(mix("#ffffff", 0, "#123456")).toBe("#123456");
  });

  it("en oscuro, las superficies son blanco sobre el fondo y los tonos, el texto sobre el fondo", () => {
    const vars = presetVariables(findPreset("dark", "dracula"));
    expect(vars["--background"]).toBe("#282A36");
    expect(vars["--shell"]).toBe(mix("#ffffff", 4, "#282A36"));
    expect(vars["--card"]).toBe(mix("#ffffff", 4.8, "#282A36"));
    expect(vars["--onyx-key"]).toBe(mix("#ffffff", 11.4, "#282A36"));
    expect(vars["--secondary-foreground"]).toBe(mix("#F8F8F2", 73, "#282A36"));
    expect(vars["--syntax-keyword"]).toBe("#FF79C6");
  });

  it("en claro, la tarjeta es el fondo al 30 % sobre blanco y el lienzo, casi negro al 2 %", () => {
    const vars = presetVariables(findPreset("light", "solarized-light"));
    expect(vars["--card"]).toBe(mix("#FAF4E5", 30, "#ffffff"));
    expect(vars["--shell"]).toBe(mix("#0a0a0c", 2, "#FAF4E5"));
    expect(vars["--muted-foreground"]).toBe(mix("#435155", 57, "#FAF4E5"));
    expect(vars["--onyx-well"]).toBeUndefined();
  });

  it("el texto sobre el acento se elige por contraste, salvo que el preset lo fije", () => {
    expect(primaryForeground("#2F71E3", "#070708", "dark")).toBe("#FFFFFF");
    expect(primaryForeground("#FFC799", "#101010", "dark")).toBe("#101010");
    expect(primaryForeground("#4078F2", "#F5F5F5", "light")).toBe("#0A0A0C");
    const gruvbox = presetVariables(findPreset("dark", "gruvbox"));
    expect(gruvbox["--primary-foreground"]).toBe("#141617");
    expect(gruvbox["--code-foreground"]).toBe("#a9b665");
  });

  it("el predeterminado no escribe nada", () => {
    expect(presetVariables(findPreset("dark", "default"))).toEqual({});
    expect(presetVariables(findPreset("light", "default"))).toEqual({});
  });
});

describe("contraste de cada preset", () => {
  it("hay 9 oscuros y 5 claros, cada uno con su tabla de sintaxis completa salvo los predeterminados", () => {
    expect(presetsFor("dark")).toHaveLength(9);
    expect(presetsFor("light")).toHaveLength(5);
    for (const preset of PRESETS) {
      if (preset.id === "default") expect(preset.syntax).toBeUndefined();
      else expect(preset.syntax, preset.id).toHaveLength(18);
    }
  });

  it.each(PRESETS.map((preset) => [`${preset.mode} ${preset.id}`, preset] as const))(
    "%s: el texto del cuerpo pasa 4,5:1 sobre el fondo, la tarjeta y el lienzo",
    (_name, preset) => {
      const colors = presetPalette(preset);
      for (const surface of [colors.background, colors.card, colors.shell]) {
        expect(contrast(colors.foreground, surface)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});
