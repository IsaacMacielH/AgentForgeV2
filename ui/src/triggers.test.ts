import { describe, expect, it } from "vitest";
import { applyTrigger, findTrigger } from "./triggers";

const ALL = ["@", "/", "#", "$"] as const;

/** El disparador con el cursor al final del texto. */
function atEnd(text: string, enabled: readonly ("@" | "/" | "#" | "$")[] = ALL) {
  return findTrigger(text, text.length, enabled);
}

describe("findTrigger", () => {
  it("una arroba al principio abre con la consulta vacía", () => {
    expect(atEnd("@")).toEqual({ char: "@", start: 0, query: "" });
  });

  it("una arroba tras un espacio lleva lo escrito como consulta", () => {
    expect(atEnd("hola @sr")).toEqual({ char: "@", start: 5, query: "sr" });
  });

  it("una arroba en medio de una palabra no abre nada", () => {
    expect(atEnd("correo a@b.com")).toBeNull();
  });

  it("una arroba tras un salto de línea abre", () => {
    expect(atEnd("línea\n@no")).toEqual({ char: "@", start: 6, query: "no" });
  });

  it("una arroba tras un tabulador abre", () => {
    expect(atEnd("a\t@x")).toEqual({ char: "@", start: 2, query: "x" });
  });

  it("la barra cuenta en la posición 0 del texto", () => {
    expect(atEnd("/rev")).toEqual({ char: "/", start: 0, query: "rev" });
  });

  it("la barra tras un espacio no abre nada", () => {
    expect(atEnd("x /rev")).toBeNull();
  });

  it("la barra en medio de una palabra no abre nada", () => {
    expect(atEnd("a/b")).toBeNull();
  });

  it("un carácter que no está en enabled no abre nada", () => {
    expect(atEnd("$5", ["@", "/", "#"])).toBeNull();
    expect(atEnd("$5")).toEqual({ char: "$", start: 0, query: "5" });
  });

  it("un dólar al principio abre con la consulta", () => {
    expect(atEnd("$revision")).toEqual({ char: "$", start: 0, query: "revision" });
  });

  it("un dólar tras un espacio abre", () => {
    expect(atEnd("hola $rev")).toEqual({ char: "$", start: 5, query: "rev" });
  });

  it("un dólar dentro de una palabra no cuenta", () => {
    expect(atEnd("correo$no")).toBeNull();
  });

  it("un dólar con consulta de más de 64 caracteres no abre nada", () => {
    expect(atEnd(`$${"a".repeat(64)}`)).toEqual({ char: "$", start: 0, query: "a".repeat(64) });
    expect(atEnd(`$${"a".repeat(65)}`)).toBeNull();
  });

  it("una consulta de más de 64 caracteres no abre nada", () => {
    expect(atEnd(`@${"a".repeat(64)}`)).toEqual({ char: "@", start: 0, query: "a".repeat(64) });
    expect(atEnd(`@${"a".repeat(65)}`)).toBeNull();
  });

  it("una consulta con otro carácter disparador no abre nada", () => {
    expect(atEnd("@a@b")).toBeNull();
    expect(atEnd("#uno$dos")).toBeNull();
  });

  it("solo mira la palabra que acaba en el cursor", () => {
    expect(findTrigger("@uno dos", 4, ALL)).toEqual({ char: "@", start: 0, query: "uno" });
    expect(findTrigger("@uno dos", 8, ALL)).toBeNull();
    expect(findTrigger("@uno", 2, ALL)).toEqual({ char: "@", start: 0, query: "u" });
  });

  it("sin palabra bajo el cursor no hay disparador", () => {
    expect(atEnd("")).toBeNull();
    expect(atEnd("hola ")).toBeNull();
  });
});

describe("applyTrigger", () => {
  it("al final del texto pone el reemplazo, un espacio y el cursor detrás", () => {
    const text = "mira @ind";
    const trigger = atEnd(text);
    expect(trigger).not.toBeNull();
    const result = applyTrigger(text, trigger!, text.length, "src/indice.ts");
    expect(result).toEqual({ text: "mira @src/indice.ts ", caret: 20 });
  });

  it("en medio de un texto conserva lo de detrás y deja el cursor tras el espacio", () => {
    const text = "mira @in y dime";
    const caret = 8;
    const trigger = findTrigger(text, caret, ["@"]);
    expect(trigger).toEqual({ char: "@", start: 5, query: "in" });
    const result = applyTrigger(text, trigger!, caret, "notas.md");
    expect(result.text).toBe("mira @notas.md  y dime");
    expect(result.caret).toBe("mira @notas.md ".length);
    expect(result.text.slice(result.caret)).toBe(" y dime");
  });
});
