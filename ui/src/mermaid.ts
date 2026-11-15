import { onThemeChange, themeColor } from "./theme/theme";

function unescapeHtml(text: string): string {
  return text
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

/** El código de cada bloque mermaid de un HTML ya generado, en orden. Función pura. */
export function mermaidSources(html: string): string[] {
  const sources: string[] = [];
  const divRegex = /<div\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = divRegex.exec(html)) !== null) {
    const attrs = match[1];
    const classMatch = /\bclass="([^"]*)"/i.exec(attrs);
    const dataMatch = /\bdata-mermaid="([^"]*)"/i.exec(attrs);
    if (classMatch && dataMatch) {
      const classes = classMatch[1].split(/\s+/);
      if (classes.includes("mermaid-block")) {
        sources.push(unescapeHtml(dataMatch[1]));
      }
    }
  }
  return sources;
}

let initialized = false;

onThemeChange(() => {
  initialized = false;
});

/** Dibuja un diagrama. Resuelve con el SVG, o rechaza si el código no vale. Carga la biblioteca la primera vez. */
export async function renderMermaid(code: string, id: string): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  if (!initialized) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: mermaidTheme((name) => themeColor(name as `--${string}`)),
      fontFamily: "inherit",
    });
    initialized = true;
  }
  const { svg } = await mermaid.render(id, code);
  return svg;
}

/** Los colores del diagrama, sacados del tema actual. Función pura sobre un lector de variables. */
export function mermaidTheme(read: (name: string) => string): Record<string, string> {
  return {
    background: read("--card"),
    primaryColor: read("--secondary"),
    primaryTextColor: read("--foreground"),
    textColor: read("--foreground"),
    lineColor: read("--muted-foreground"),
    primaryBorderColor: read("--muted-foreground"),
  };
}
