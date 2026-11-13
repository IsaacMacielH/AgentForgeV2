import { describe, expect, it } from "vitest";
import type { TextoGuardado } from "./generated/TextoGuardado";
import { filterTexts, findText, textsFor, toPickerItems, validName } from "./savedTexts";
import { applyTrigger, findTrigger } from "./triggers";

const texto = (nombre: string, extra: Partial<TextoGuardado> = {}): TextoGuardado => ({
  id: `id-${nombre}-${extra.espacio ?? "global"}`,
  tipo: "comando",
  nombre,
  descripcion: "",
  texto: "hola",
  espacio: null,
  ...extra,
});

describe("validName", () => {
  it("acepta minúsculas, cifras y guiones, de 1 a 32 caracteres", () => {
    expect(validName("revisar")).toBe(true);
    expect(validName("a1")).toBe(true);
    expect(validName("mi-comando")).toBe(true);
    expect(validName("a".repeat(32))).toBe(true);
  });

  it("rechaza lo vacío, lo largo, mayúsculas, espacios y un guion al principio", () => {
    expect(validName("")).toBe(false);
    expect(validName("a".repeat(33))).toBe(false);
    expect(validName("Mayus")).toBe(false);
    expect(validName("Con Mayus")).toBe(false);
    expect(validName("con espacio")).toBe(false);
    expect(validName("-x")).toBe(false);
    expect(validName("año")).toBe(false);
  });
});

describe("textsFor", () => {
  it("uno del proyecto tapa al global del mismo nombre", () => {
    const global = texto("revisar", { texto: "global" });
    const local = texto("revisar", { texto: "local", espacio: "p" });
    expect(textsFor([global, local], "comando", "p")).toEqual([local]);
    expect(textsFor([local, global], "comando", "p")).toEqual([local]);
  });

  it("deja fuera los de otro proyecto y los de otro tipo, y ordena por nombre", () => {
    const list = [
      texto("zeta"),
      texto("ajeno", { espacio: "otro" }),
      texto("firma", { tipo: "snippet" }),
      texto("alfa", { espacio: "p" }),
    ];
    expect(textsFor(list, "comando", "p").map((t) => t.nombre)).toEqual(["alfa", "zeta"]);
    expect(textsFor(list, "snippet", "p").map((t) => t.nombre)).toEqual(["firma"]);
  });
});

describe("filterTexts", () => {
  const list = [
    texto("arreglar", { descripcion: "Encuentra el fallo y lo corrige" }),
    texto("usa"),
    texto("pausa"),
    texto("revisar", { descripcion: "Usa las reglas del proyecto" }),
  ];

  it("sin consulta, todos en su orden", () => {
    expect(filterTexts(list, "")).toEqual(list);
  });

  it("primero los que empiezan por lo escrito y después los que lo contienen en el nombre o la descripción", () => {
    expect(filterTexts(list, "us").map((t) => t.nombre)).toEqual(["usa", "pausa", "revisar"]);
    expect(filterTexts(list, "fallo").map((t) => t.nombre)).toEqual(["arreglar"]);
    expect(filterTexts(list, "nada")).toEqual([]);
  });
});

describe("toPickerItems", () => {
  it("la fila lleva el prefijo y el nombre, y la descripción si hay", () => {
    const items = toPickerItems([texto("usa", { descripcion: "Usa algo" }), texto("pausa")], "/");
    expect(items).toEqual([
      { id: "id-usa-global", label: "/usa", detail: "Usa algo" },
      { id: "id-pausa-global", label: "/pausa" },
    ]);
    expect(toPickerItems([texto("firma")], "#")[0].label).toBe("#firma");
  });
});

describe("findText", () => {
  const list = [texto("usa"), texto("firma", { tipo: "snippet", texto: "Un saludo, Ana" })];

  it("devuelve el texto de la fila elegida, o nada si el id no está", () => {
    expect(findText(list, "id-firma-global")?.texto).toBe("Un saludo, Ana");
    expect(findText(list, "id-otro-global")).toBeUndefined();
  });

  it("como lo usa el compositor, el texto del snippet sustituye a #nombre, almohadilla incluida", () => {
    const text = "Gracias. #fir";
    const trigger = findTrigger(text, text.length, ["#"]);
    expect(trigger).not.toBeNull();
    const snippet = findText(list, "id-firma-global")!;
    const result = applyTrigger(text, { ...trigger!, start: trigger!.start - 1 }, text.length, snippet.texto);
    expect(result).toEqual({ text: "Gracias. Un saludo, Ana ", caret: "Gracias. Un saludo, Ana ".length });
    const first = findTrigger("#f", 2, ["#"])!;
    expect(applyTrigger("#f", { ...first, start: first.start - 1 }, 2, "uno\ndos").text).toBe("uno\ndos ");
  });
});
