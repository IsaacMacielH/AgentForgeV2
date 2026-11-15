import { describe, expect, it } from "vitest";
import type { DiffFile } from "./diff";
import { sliceFile, uncovered } from "./walkthrough";

function sampleFile(): DiffFile {
  return {
    path: "src/sample.ts",
    status: "modified",
    binary: false,
    added: 3,
    removed: 2,
    hunks: [
      {
        header: "@@ -1,10 +1,11 @@",
        lines: [
          { kind: "ctx", oldLine: 1, newLine: 1, text: "line 1" },
          { kind: "ctx", oldLine: 2, newLine: 2, text: "line 2" },
          { kind: "ctx", oldLine: 3, newLine: 3, text: "line 3" },
          { kind: "ctx", oldLine: 4, newLine: 4, text: "line 4" },
          { kind: "del", oldLine: 5, newLine: null, text: "line 5 del" },
          { kind: "add", oldLine: 5, newLine: 5, text: "line 5 add" },
          { kind: "ctx", oldLine: 6, newLine: 6, text: "line 6" },
          { kind: "ctx", oldLine: 7, newLine: 7, text: "line 7" },
          { kind: "ctx", oldLine: 8, newLine: 8, text: "line 8" },
          { kind: "ctx", oldLine: 9, newLine: 9, text: "line 9" },
          { kind: "ctx", oldLine: 10, newLine: 10, text: "line 10" },
        ],
      },
    ],
  };
}

describe("sliceFile", () => {
  it("un rango de una línea deja tres de contexto a cada lado", () => {
    const file = sampleFile();
    // Línea 5 es la modificada (del en oldLine 5, add con newLine 5).
    // Con rango [5, 5], debe tomar firstIndex = 5 (newLine 5), lastIndex = 5.
    // 3 de contexto a cada lado: desde index 5 - 3 = 2 hasta 5 + 3 = 8.
    // Index 2 es line 3 (newLine 3). Index 8 es line 8 (newLine 8).
    const sliced = sliceFile(file, 5, 5);

    expect(sliced.hunks).toHaveLength(1);
    const hunk = sliced.hunks[0];
    expect(hunk.header).toBe("@@ -1,10 +1,11 @@");
    expect(hunk.lines).toHaveLength(7); // indices 2, 3, 4, 5, 6, 7, 8
    expect(hunk.lines[0]).toEqual({ kind: "ctx", oldLine: 3, newLine: 3, text: "line 3" });
    expect(hunk.lines[1]).toEqual({ kind: "ctx", oldLine: 4, newLine: 4, text: "line 4" });
    expect(hunk.lines[2]).toEqual({ kind: "del", oldLine: 5, newLine: null, text: "line 5 del" });
    expect(hunk.lines[3]).toEqual({ kind: "add", oldLine: 5, newLine: 5, text: "line 5 add" });
    expect(hunk.lines[4]).toEqual({ kind: "ctx", oldLine: 6, newLine: 6, text: "line 6" });
    expect(hunk.lines[5]).toEqual({ kind: "ctx", oldLine: 7, newLine: 7, text: "line 7" });
    expect(hunk.lines[6]).toEqual({ kind: "ctx", oldLine: 8, newLine: 8, text: "line 8" });
  });

  it("un rango que cae en dos hunks devuelve los dos", () => {
    const file: DiffFile = {
      path: "multi.ts",
      status: "modified",
      binary: false,
      added: 2,
      removed: 0,
      hunks: [
        {
          header: "@@ -1,5 +1,6 @@",
          lines: [
            { kind: "ctx", oldLine: 1, newLine: 1, text: "line 1" },
            { kind: "add", oldLine: null, newLine: 2, text: "line 2 added" },
            { kind: "ctx", oldLine: 2, newLine: 3, text: "line 3" },
          ],
        },
        {
          header: "@@ -50,5 +51,6 @@",
          lines: [
            { kind: "ctx", oldLine: 50, newLine: 51, text: "line 51" },
            { kind: "add", oldLine: null, newLine: 52, text: "line 52 added" },
            { kind: "ctx", oldLine: 51, newLine: 53, text: "line 53" },
          ],
        },
      ],
    };

    const sliced = sliceFile(file, 2, 52);
    expect(sliced.hunks).toHaveLength(2);
    expect(sliced.hunks[0].lines).toHaveLength(3);
    expect(sliced.hunks[1].lines).toHaveLength(3);
    expect(sliced.added).toBe(2);
    expect(sliced.removed).toBe(0);
  });

  it("un rango fuera del archivo deja hunks: [] y totales en cero", () => {
    const file = sampleFile();
    const sliced = sliceFile(file, 100, 200);

    expect(sliced.hunks).toEqual([]);
    expect(sliced.added).toBe(0);
    expect(sliced.removed).toBe(0);
  });

  it("added y removed cuentan solo lo que queda", () => {
    const file: DiffFile = {
      path: "counts.ts",
      status: "modified",
      binary: false,
      added: 5,
      removed: 5,
      hunks: [
        {
          header: "@@ -1,20 +1,20 @@",
          lines: [
            { kind: "del", oldLine: 1, newLine: null, text: "del 1" },
            { kind: "add", oldLine: null, newLine: 1, text: "add 1" },
            { kind: "ctx", oldLine: 2, newLine: 2, text: "ctx 2" },
            { kind: "ctx", oldLine: 3, newLine: 3, text: "ctx 3" },
            { kind: "ctx", oldLine: 4, newLine: 4, text: "ctx 4" },
            { kind: "ctx", oldLine: 5, newLine: 5, text: "ctx 5" },
            { kind: "ctx", oldLine: 6, newLine: 6, text: "ctx 6" },
            { kind: "del", oldLine: 7, newLine: null, text: "del 7" },
            { kind: "add", oldLine: null, newLine: 7, text: "add 7" },
            { kind: "del", oldLine: 8, newLine: null, text: "del 8" },
            { kind: "add", oldLine: null, newLine: 8, text: "add 8" },
            { kind: "ctx", oldLine: 9, newLine: 9, text: "ctx 9" },
            { kind: "ctx", oldLine: 10, newLine: 10, text: "ctx 10" },
            { kind: "ctx", oldLine: 11, newLine: 11, text: "ctx 11" },
            { kind: "ctx", oldLine: 12, newLine: 12, text: "ctx 12" },
            { kind: "ctx", oldLine: 13, newLine: 13, text: "ctx 13" },
            { kind: "del", oldLine: 14, newLine: null, text: "del 14" },
            { kind: "add", oldLine: null, newLine: 14, text: "add 14" },
            { kind: "del", oldLine: 15, newLine: null, text: "del 15" },
            { kind: "add", oldLine: null, newLine: 15, text: "add 15" },
          ],
        },
      ],
    };

    // Range [7, 8]: target lines are at indices 8 and 10.
    // firstIndex = 8 (add 7), lastIndex = 10 (add 8).
    // Context: index 8 - 3 = 5 (ctx 5) to index 10 + 3 = 13 (ctx 11).
    // Lines included:
    // 5: ctx 5
    // 6: ctx 6
    // 7: del 7
    // 8: add 7
    // 9: del 8
    // 10: add 8
    // 11: ctx 9
    // 12: ctx 10
    // 13: ctx 11
    // Total lines: 9.
    // added should be 2 (add 7, add 8).
    // removed should be 2 (del 7, del 8).
    // Original file had 5 added and 5 removed.
    const sliced = sliceFile(file, 7, 8);
    expect(sliced.hunks[0].lines).toHaveLength(9);
    expect(sliced.added).toBe(2);
    expect(sliced.removed).toBe(2);
  });
});

describe("uncovered", () => {
  it("devuelve las rutas no cubiertas respetando el orden y sin repetir", () => {
    const paths = ["c.txt", "a.txt", "b.txt", "a.txt", "d.txt", "c.txt"];
    const covered = ["b.txt", "e.txt"];

    const result = uncovered(paths, covered);
    expect(result).toEqual(["c.txt", "a.txt", "d.txt"]);
  });

  it("devuelve array vacío si todas están cubiertas o si paths está vacío", () => {
    expect(uncovered([], ["a.txt"])).toEqual([]);
    expect(uncovered(["a.txt", "b.txt"], ["b.txt", "a.txt"])).toEqual([]);
  });
});
