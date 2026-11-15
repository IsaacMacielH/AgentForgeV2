import { describe, expect, it } from "vitest";
import { mermaidSources, mermaidTheme } from "./mermaid";

describe("mermaidSources", () => {
  it("con cero bloques devuelve lista vacía", () => {
    expect(mermaidSources("<p>Hola mundo</p>")).toEqual([]);
    expect(mermaidSources("")).toEqual([]);
    expect(mermaidSources('<div class="md-code"><pre><code>let x = 1;</code></pre></div>')).toEqual([]);
  });

  it("con un bloque devuelve su código", () => {
    const html =
      '<div class="mermaid-block" data-mermaid="graph TD;\nA--&gt;B;"><pre><code>graph TD;\nA--&gt;B;</code></pre></div>';
    expect(mermaidSources(html)).toEqual(["graph TD;\nA-->B;"]);
  });

  it("con dos bloques devuelve los códigos en orden", () => {
    const html =
      '<p>Primer diagrama:</p>' +
      '<div class="mermaid-block" data-mermaid="graph TD;\nA--&gt;B;"><pre><code>graph TD;\nA--&gt;B;</code></pre></div>' +
      '<p>Segundo diagrama:</p>' +
      '<div class="mermaid-block" data-mermaid="sequenceDiagram\nAlice-&gt;&gt;John: Hello"><pre><code>...</code></pre></div>';
    expect(mermaidSources(html)).toEqual([
      "graph TD;\nA-->B;",
      "sequenceDiagram\nAlice->>John: Hello",
    ]);
  });

  it("devuelve entidades HTML sin escapar", () => {
    const html =
      '<div class="mermaid-block" data-mermaid="A[&quot;Texto &lt;hola&gt; &amp; &apos;adios&apos;&quot;]">' +
      '<pre><code>...</code></pre></div>';
    expect(mermaidSources(html)).toEqual(['A["Texto <hola> & \'adios\'"]']);
  });
});

describe("mermaidTheme", () => {
  it("asigna los colores del lector simulado", () => {
    const fakeVars: Record<string, string> = {
      "--card": "#131317",
      "--secondary": "#ffffff14",
      "--foreground": "#ffffff",
      "--muted-foreground": "#87888f",
    };
    const read = (name: string) => fakeVars[name] ?? "";
    const theme = mermaidTheme(read);

    expect(theme).toEqual({
      background: "#131317",
      primaryColor: "#ffffff14",
      primaryTextColor: "#ffffff",
      textColor: "#ffffff",
      lineColor: "#87888f",
      primaryBorderColor: "#87888f",
    });
  });
});
