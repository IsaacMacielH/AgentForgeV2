import { describe, expect, it, vi } from "vitest";
import { defaultParse, IncrementalMarkdown, splitBlocks } from "./markdown";

describe("splitBlocks", () => {
  it("no parte dentro de un bloque de código", () => {
    const t = "uno\n\n```rust\nlet a = 1;\n\nlet b = 2;\n```\n\ndos";
    expect(splitBlocks(t).map((b) => b.source)).toEqual(["uno", "```rust\nlet a = 1;\n\nlet b = 2;\n```", "dos"]);
  });

  it("marca como abierto solo el último bloque", () => {
    expect(splitBlocks("uno\n\ndos").map((b) => b.open)).toEqual([false, true]);
  });
});

describe("IncrementalMarkdown", () => {
  it("no vuelve a analizar un bloque cerrado al llegar un delta", () => {
    const parse = vi.fn((s: string) => `<p>${s}</p>`);
    const md = new IncrementalMarkdown(parse);
    md.update("uno\n\ndo", false);
    expect(parse).toHaveBeenCalledTimes(2);
    md.update("uno\n\ndos", false);
    expect(parse).toHaveBeenCalledTimes(3);
    expect(parse.mock.calls.filter(([s]) => s === "uno")).toHaveLength(1);
  });

  it("al terminar cierra el último bloque", () => {
    const md = new IncrementalMarkdown((s) => s);
    md.update("uno", false);
    expect(md.blocks[0].closed).toBe(false);
    md.update("uno", true);
    expect(md.blocks[0].closed).toBe(true);
  });

  it("un bloque de código abierto no rompe el resultado", () => {
    const md = new IncrementalMarkdown();
    const [bloque] = md.update("```rust\nlet a = 1;", false);
    expect(bloque.html).toContain("<pre><code>let a = 1;");
    expect(bloque.closed).toBe(false);
  });

  it("resalta solo los bloques cerrados y escapa el HTML crudo", () => {
    expect(defaultParse("```rust\nfn a() {}\n```", true)).toContain("hljs-");
    expect(defaultParse("```rust\nfn a() {}\n```", false)).not.toContain("hljs-");
    expect(defaultParse("<img src=x onerror=y>", true)).not.toContain("<img");
  });
});
