import { describe, expect, it } from "vitest";
import type { Raiz } from "./generated/Raiz";
import { mentionText, rankMentions } from "./mentions";
import { type FileEntry, normalize } from "./search";

function raiz(id: string, ruta: string): Raiz {
  return { id, ruta, es_git: false, acceso: "lectura_escritura", origen: "dialogo", estado_config: "sin_configuracion", elementos_config: [] };
}

const ROOTS = [raiz("r1", "C:\\proyecto"), raiz("r2", "D:\\otra carpeta"), raiz("r3", "E:\\libs")];

function entry(path: string, root = "r1"): FileEntry {
  const cut = path.lastIndexOf("/");
  const name = cut < 0 ? path : path.slice(cut + 1);
  const dir = cut < 0 ? "" : path.slice(0, cut);
  return { root, rootPath: "C:\\proyecto", path, name, dir, key: normalize(path), nameKey: normalize(name) };
}

describe("mentionText", () => {
  it("en la primera carpeta inserta la ruta relativa con barras", () => {
    expect(mentionText(ROOTS, "r1", "src/indice.ts")).toBe("@src/indice.ts");
  });

  it("en otra carpeta inserta la ruta absoluta de Windows", () => {
    expect(mentionText(ROOTS, "r3", "pkg/mod.rs")).toBe("@E:\\libs\\pkg\\mod.rs");
  });

  it("una ruta con espacios va entre comillas tras la arroba", () => {
    expect(mentionText(ROOTS, "r1", "docs/mi nota.md")).toBe('@"docs/mi nota.md"');
    expect(mentionText(ROOTS, "r2", "a.md")).toBe('@"D:\\otra carpeta\\a.md"');
  });
});

describe("rankMentions", () => {
  it("con la consulta vacía da los primeros por orden alfabético", () => {
    const index = [entry("zeta.md"), entry("src/b.ts"), entry("alfa.md"), entry("src/a.ts")];
    expect(rankMentions(index, "").map((file) => file.path)).toEqual(["alfa.md", "src/a.ts", "src/b.ts", "zeta.md"]);
  });

  it("lo que coincide por nombre va antes que lo que coincide por carpeta", () => {
    const index = [entry("ind/otro.ts"), entry("src/indice.ts")];
    expect(rankMentions(index, "ind").map((file) => file.path)).toEqual(["src/indice.ts", "ind/otro.ts"]);
  });

  it("no da más de 20", () => {
    const index = Array.from({ length: 30 }, (_, n) => entry(`f${String(n).padStart(2, "0")}.ts`));
    expect(rankMentions(index, "")).toHaveLength(20);
    expect(rankMentions(index, "f")).toHaveLength(20);
  });

  it("no cambia el índice que recibe", () => {
    const index = [entry("b.md"), entry("a.md")];
    rankMentions(index, "");
    expect(index.map((file) => file.path)).toEqual(["b.md", "a.md"]);
  });
});
