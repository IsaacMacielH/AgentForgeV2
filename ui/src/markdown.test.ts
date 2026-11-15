import { describe, expect, it, vi } from "vitest";
import { IncrementalMarkdown, parseBlock, splitBlocks } from "./markdown";

describe("bloques", () => {
  it("parte por líneas en blanco", () => {
    expect(splitBlocks("uno\n\ndos\ntres\n\n\ncuatro")).toEqual(["uno", "dos\ntres", "cuatro"]);
  });

  it("no corta un bloque de código, ni abierto", () => {
    expect(splitBlocks("a\n\n```rust\nfn a() {}\n\nfn b() {}\n```\n\nc")).toEqual([
      "a",
      "```rust\nfn a() {}\n\nfn b() {}\n```",
      "c",
    ]);
    expect(splitBlocks("```\nabierto\n\nsigue")).toEqual(["```\nabierto\n\nsigue"]);
  });
});

describe("análisis incremental", () => {
  it("un bloque cerrado no se vuelve a analizar al llegar un delta", () => {
    const parse = vi.fn((block: string) => `<p>${block}</p>`);
    const md = new IncrementalMarkdown(parse);
    expect(md.render("uno\n\ndo")).toBe("<p>uno</p><p>do</p>");
    expect(parse).toHaveBeenCalledTimes(2);
    parse.mockClear();
    expect(md.render("uno\n\ndos")).toBe("<p>uno</p><p>dos</p>");
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenCalledWith("dos");
  });

  it("si el texto cambia antes, vuelve a analizar desde ahí", () => {
    const parse = vi.fn((block: string) => block);
    const md = new IncrementalMarkdown(parse);
    md.render("a\n\nb\n\nc");
    parse.mockClear();
    expect(md.render("x\n\nb\n\nc")).toBe("xbc");
    expect(parse).toHaveBeenCalledTimes(3);
  });

  it("un bloque de código abierto no rompe el resultado", () => {
    const html = new IncrementalMarkdown().render("Mira:\n\n```rust\nfn a(");
    expect(html).toContain("<pre><code>");
    expect(html).toContain("fn");
  });

  it("un texto vacío da vacío", () => {
    expect(new IncrementalMarkdown().render("")).toBe("");
  });
});

describe("el texto del modelo es un dato", () => {
  it("escapa el HTML", () => {
    const html = parseBlock('<script>alert(1)</script><img src=x onerror="a()">');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script");
  });

  it("no descarga imágenes", () => {
    const html = parseBlock("![texto](https://example.com/rastreo.png)");
    expect(html).not.toContain("<img");
    expect(html).toContain("texto");
  });

  it("solo deja enlaces seguros", () => {
    expect(parseBlock("[a](javascript:alert(1))")).not.toContain("<a");
    expect(parseBlock("[a](https://example.com)")).toContain('href="https://example.com"');
  });

  it("resalta los lenguajes conocidos y escapa los demás", () => {
    expect(parseBlock("```rust\nfn a() {}\n```")).toContain("hljs-keyword");
    expect(parseBlock("```cobol\n<b>\n```")).toContain("&lt;b&gt;");
  });
});

describe("cómo se ve", () => {
  it("un bloque de código lleva su lenguaje y un botón para copiarlo", () => {
    const html = parseBlock("```ts\nconst a = 1;\n```");
    expect(html).toContain('<div class="md-code">');
    expect(html).toContain("<span>ts</span>");
    expect(html).toContain("data-copy-code");
    expect(parseBlock("```\nsin lenguaje\n```")).toContain("<span>código</span>");
  });

  it("una tabla va en su caja, y un enlace con el icono de abrir fuera", () => {
    expect(parseBlock("| a | b |\n|---|---|\n| 1 | 2 |")).toMatch(/^<div class="md-table"><table>/);
    expect(parseBlock("[a](https://example.com)")).toMatch(/<a href="https:\/\/example.com">a<svg/);
  });

  it("el nombre del lenguaje también es un dato", () => {
    expect(parseBlock('```<img src=x>\nx\n```')).not.toContain("<img");
  });

  it("un bloque mermaid produce un div.mermaid-block con el código en data-mermaid", () => {
    const html = parseBlock("```mermaid\ngraph TD;\nA-->B;\n```");
    expect(html).toContain('<div class="mermaid-block" data-mermaid="graph TD;\nA--&gt;B;">');
    expect(html).toContain("<pre><code>graph TD;\nA--&gt;B;</code></pre>");
  });

  it("un código con <, & y \" queda escapado en el atributo y en el pre", () => {
    const html = parseBlock('```mermaid\nA["Texto <hola> & \\"adios\\""]\n```');
    expect(html).toContain('data-mermaid="A[&quot;Texto &lt;hola&gt; &amp; \\&quot;adios\\&quot;&quot;]"');
    expect(html).toContain('<code>A[&quot;Texto &lt;hola&gt; &amp; \\&quot;adios\\&quot;&quot;]</code>');
  });

  it("un bloque rust no cambia", () => {
    const html = parseBlock("```rust\nfn a() {}\n```");
    expect(html).not.toContain("mermaid-block");
    expect(html).toContain('<div class="md-code">');
    expect(html).toContain("hljs-keyword");
  });
});
