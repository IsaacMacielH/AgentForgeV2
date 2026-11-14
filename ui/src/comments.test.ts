import { describe, expect, it } from "vitest";
import { formatComment, formatQuote, type LineRange, pickLine } from "./comments";

describe("pickLine", () => {
  it("sin shift empieza un rango de una línea", () => {
    const current: LineRange = { path: "a.ts", side: "new", from: 3, to: 5 };
    expect(pickLine(current, "a.ts", "new", 8, false)).toEqual({ path: "a.ts", side: "new", from: 8, to: 8 });
    expect(pickLine(null, "a.ts", "old", 2, false)).toEqual({ path: "a.ts", side: "old", from: 2, to: 2 });
  });

  it("con shift hacia abajo extiende el rango", () => {
    const current: LineRange = { path: "a.ts", side: "new", from: 3, to: 3 };
    expect(pickLine(current, "a.ts", "new", 7, true)).toEqual({ path: "a.ts", side: "new", from: 3, to: 7 });
  });

  it("con shift hacia arriba deja el rango ordenado", () => {
    const current: LineRange = { path: "a.ts", side: "new", from: 10, to: 10 };
    expect(pickLine(current, "a.ts", "new", 4, true)).toEqual({ path: "a.ts", side: "new", from: 4, to: 10 });
  });

  it("con shift en otro archivo o en otro lado empieza uno nuevo", () => {
    const current: LineRange = { path: "a.ts", side: "new", from: 3, to: 5 };
    expect(pickLine(current, "b.ts", "new", 9, true)).toEqual({ path: "b.ts", side: "new", from: 9, to: 9 });
    expect(pickLine(current, "a.ts", "old", 9, true)).toEqual({ path: "a.ts", side: "old", from: 9, to: 9 });
  });

  it("con shift y sin rango empieza uno", () => {
    expect(pickLine(null, "a.ts", "new", 4, true)).toEqual({ path: "a.ts", side: "new", from: 4, to: 4 });
  });
});

describe("formatComment", () => {
  it("de una línea dice «línea N»", () => {
    const range: LineRange = { path: "src/app.ts", side: "new", from: 12, to: 12 };
    expect(formatComment(range, ["const a = 1;"], "Ponle otro nombre.")).toBe(
      "Sobre `src/app.ts`, línea 12:\n> const a = 1;\nPonle otro nombre.",
    );
  });

  it("de un rango cita cada línea", () => {
    const range: LineRange = { path: "src/app.ts", side: "new", from: 12, to: 14 };
    expect(formatComment(range, ["const a = 1;", "const b = 2;", "const c = 3;"], "Usa una sola constante.")).toBe(
      ["Sobre `src/app.ts`, líneas 12-14:", "> const a = 1;", "> const b = 2;", "> const c = 3;", "Usa una sola constante."].join(
        "\n",
      ),
    );
  });

  it("con más de 12 líneas cita 12 y añade «> …»", () => {
    const range: LineRange = { path: "x.txt", side: "old", from: 1, to: 20 };
    const quoted = Array.from({ length: 20 }, (_, index) => `línea ${index + 1}`);
    const rows = formatComment(range, quoted, "Sobra todo esto.").split("\n");
    expect(rows[0]).toBe("Sobre `x.txt`, líneas 1-20:");
    expect(rows.slice(1, 13)).toEqual(quoted.slice(0, 12).map((line) => `> ${line}`));
    expect(rows[13]).toBe("> …");
    expect(rows[14]).toBe("Sobra todo esto.");
    expect(rows).toHaveLength(15);
  });
});

describe("formatQuote", () => {
  it("de una línea cita sin nota", () => {
    const range: LineRange = { path: "notas.md", side: "new", from: 3, to: 3 };
    expect(formatQuote(range, ["tercera"])).toBe("Sobre `notas.md`, línea 3:\n> tercera");
  });

  it("de un rango es lo mismo que formatComment sin la nota", () => {
    const range: LineRange = { path: "src/app.ts", side: "new", from: 1, to: 2 };
    const quoted = ["const a = 1;", "const b = 2;"];
    expect(formatQuote(range, quoted)).toBe("Sobre `src/app.ts`, líneas 1-2:\n> const a = 1;\n> const b = 2;");
    expect(formatComment(range, quoted, "nota")).toBe(`${formatQuote(range, quoted)}\nnota`);
  });

  it("con más de 12 líneas cita 12 y acaba en «> …»", () => {
    const range: LineRange = { path: "x.txt", side: "new", from: 1, to: 20 };
    const quoted = Array.from({ length: 20 }, (_, index) => `línea ${index + 1}`);
    const rows = formatQuote(range, quoted).split("\n");
    expect(rows).toHaveLength(14);
    expect(rows.at(-1)).toBe("> …");
  });
});
