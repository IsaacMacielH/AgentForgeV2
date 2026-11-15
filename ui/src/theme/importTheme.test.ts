import { describe, expect, it } from "vitest";
import { importVsCodeTheme, MAX_THEME_BYTES, normalizeColor, stripJsonc } from "./importTheme";

describe("stripJsonc", () => {
  it("elimina comentarios de línea //", () => {
    const input = '{\n  // comentario de línea\n  "clave": "valor"\n}';
    const output = stripJsonc(input);
    expect(JSON.parse(output)).toEqual({ clave: "valor" });
  });

  it("elimina comentarios de bloque /* */", () => {
    const input = '{\n  /* comentario\n  de bloque */\n  "clave": "valor"\n}';
    const output = stripJsonc(input);
    expect(JSON.parse(output)).toEqual({ clave: "valor" });
  });

  it("elimina comas finales en objetos y listas", () => {
    const input = '{\n  "lista": [1, 2, ],\n  "obj": { "a": "b", },\n}';
    const output = stripJsonc(input);
    expect(JSON.parse(output)).toEqual({ lista: [1, 2], obj: { a: "b" } });
  });

  it("no toca //, /* */ ni comas dentro de cadenas", () => {
    const input = '{\n  "url": "https://ejemplo.com//ruta,fin",\n  "comentario": "/* no es bloque */"\n}';
    const output = stripJsonc(input);
    expect(JSON.parse(output)).toEqual({
      url: "https://ejemplo.com//ruta,fin",
      comentario: "/* no es bloque */",
    });
  });
});

describe("normalizeColor", () => {
  it("normaliza las tres formas: #rgb, #rrggbb y #rrggbbaa (descartando alfa)", () => {
    expect(normalizeColor("#abc")).toBe("#aabbcc");
    expect(normalizeColor("#101418")).toBe("#101418");
    expect(normalizeColor("#3b82f680")).toBe("#3b82f6");
  });

  it("convierte mayúsculas a minúsculas", () => {
    expect(normalizeColor("#ABC")).toBe("#aabbcc");
    expect(normalizeColor("#FF5555")).toBe("#ff5555");
    expect(normalizeColor("#FF5555CC")).toBe("#ff5555");
  });

  it("devuelve null con valores que no son colores válidos", () => {
    expect(normalizeColor("no-color")).toBeNull();
    expect(normalizeColor("#12")).toBeNull();
    expect(normalizeColor("#12345")).toBeNull();
    expect(normalizeColor("#1234567")).toBeNull();
    expect(normalizeColor(123)).toBeNull();
    expect(normalizeColor(null)).toBeNull();
    expect(normalizeColor(undefined)).toBeNull();
    expect(normalizeColor({})).toBeNull();
  });
});

describe("importVsCodeTheme", () => {
  it("importa un tema oscuro mínimo con sus tres colores y 18 colores de sintaxis", () => {
    const json = JSON.stringify({
      name: "Oscuro Mínimo",
      type: "dark",
      colors: {
        "editor.background": "#101418",
        "editor.foreground": "#e6e6e6",
        "button.background": "#3b82f6",
      },
      tokenColors: [
        { scope: "comment", settings: { foreground: "#7c7c7c" } },
      ],
    });

    const result = importVsCodeTheme(json, "tema.json");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preset).toEqual({
      id: "importado-oscuro-minimo",
      label: "Oscuro Mínimo",
      mode: "dark",
      background: "#101418",
      foreground: "#e6e6e6",
      primary: "#3b82f6",
      syntax: [
        "#7c7c7c", // comment
        "#e6e6e6", // punctuation (fallback a foreground)
        "#e6e6e6", // property
        "#e6e6e6", // deleted
        "#e6e6e6", // inserted
        "#e6e6e6", // tag
        "#e6e6e6", // constant
        "#e6e6e6", // number
        "#e6e6e6", // string
        "#e6e6e6", // attr-name
        "#e6e6e6", // builtin
        "#e6e6e6", // operator
        "#e6e6e6", // variable
        "#e6e6e6", // attr-value
        "#e6e6e6", // keyword
        "#e6e6e6", // function
        "#e6e6e6", // class-name
        "#e6e6e6", // regex
      ],
    });
    expect(result.preset.syntax).toHaveLength(18);
  });

  it("importa un tema claro sin type deduciéndolo por luminancia y usando acento base si falta", () => {
    const json = JSON.stringify({
      name: "Claro Sin Tipo",
      colors: {
        "editor.background": "#ffffff",
        "editor.foreground": "#111111",
      },
    });

    const result = importVsCodeTheme(json, "tema.json");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preset.mode).toBe("light");
    expect(result.preset.primary).toBe("#2F75C3");
  });

  it("soporta scope como lista y como cadena con comas", () => {
    const json = JSON.stringify({
      name: "Scopes Mixtos",
      type: "dark",
      colors: {
        "editor.background": "#101418",
        "editor.foreground": "#ffffff",
        "button.background": "#2f71e3",
      },
      tokenColors: [
        { scope: ["comment", "punctuation"], settings: { foreground: "#666666" } },
        { scope: "keyword, storage.type", settings: { foreground: "#ff0077" } },
        { scope: "string", settings: { foreground: "#00ff88" } },
      ],
    });

    const result = importVsCodeTheme(json, "tema.json");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preset.syntax?.[0]).toBe("#666666"); // comment
    expect(result.preset.syntax?.[1]).toBe("#666666"); // punctuation
    expect(result.preset.syntax?.[8]).toBe("#00ff88"); // string
    expect(result.preset.syntax?.[14]).toBe("#ff0077"); // keyword
  });

  it("sin tokenColors toda la sintaxis usa el foreground del preset", () => {
    const json = JSON.stringify({
      name: "Sin Sintaxis",
      type: "dark",
      colors: {
        "editor.background": "#000000",
        "editor.foreground": "#f0f0f0",
      },
    });

    const result = importVsCodeTheme(json, "tema.json");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preset.syntax).toHaveLength(18);
    for (const color of result.preset.syntax ?? []) {
      expect(color).toBe("#f0f0f0");
    }
  });

  it("usa el nombre del archivo sin extensión si no trae name y normaliza el id", () => {
    const json = JSON.stringify({
      colors: {
        "editor.background": "#101010",
        "editor.foreground": "#ffffff",
      },
    });

    const result = importVsCodeTheme(json, "Mi Tema Café.json");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preset.label).toBe("Mi Tema Café");
    expect(result.preset.id).toBe("importado-mi-tema-cafe");
  });

  it("falla con archivo demasiado grande (> MAX_THEME_BYTES)", () => {
    const large = " ".repeat(MAX_THEME_BYTES + 1);
    const result = importVsCodeTheme(large, "grande.json");
    expect(result).toEqual({ ok: false, error: "El archivo es demasiado grande." });
  });

  it("falla si no es un JSON válido tras stripJsonc", () => {
    const result = importVsCodeTheme("no es json", "invalido.json");
    expect(result).toEqual({ ok: false, error: "No es un archivo JSON de tema." });
  });

  it("falla si el tema usa include", () => {
    const json = JSON.stringify({
      include: "./otro-tema.json",
      colors: {
        "editor.background": "#000000",
        "editor.foreground": "#ffffff",
      },
    });
    const result = importVsCodeTheme(json, "con-include.json");
    expect(result).toEqual({
      ok: false,
      error: 'Este tema depende de otro archivo: en VS Code, ejecuta "Developer: Generate Color Theme From Current Settings" e importa el resultado.',
    });
  });

  it("falla si falta el color de fondo o de texto", () => {
    const sinFondo = JSON.stringify({
      colors: { "editor.foreground": "#ffffff" },
    });
    expect(importVsCodeTheme(sinFondo, "sin-fondo.json")).toEqual({
      ok: false,
      error: "El tema no dice su color de fondo o de texto.",
    });

    const sinTexto = JSON.stringify({
      colors: { "editor.background": "#000000" },
    });
    expect(importVsCodeTheme(sinTexto, "sin-texto.json")).toEqual({
      ok: false,
      error: "El tema no dice su color de fondo o de texto.",
    });
  });

  it("falla si el contraste entre fondo y texto no llega a 4,5:1", () => {
    const json = JSON.stringify({
      colors: {
        "editor.background": "#202020",
        "editor.foreground": "#333333",
      },
    });
    const result = importVsCodeTheme(json, "poco-contraste.json");
    expect(result).toEqual({
      ok: false,
      error: "El texto de este tema no se lee bien sobre su fondo.",
    });
  });
});
