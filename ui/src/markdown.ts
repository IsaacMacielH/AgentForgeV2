// Markdown incremental: solo se vuelve a analizar el último bloque de un texto que crece.
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import { Marked, Renderer } from "marked";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("json", json);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("typescript", typescript);

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const SAFE_LINK = /^(https?:|mailto:)/i;
const defaultTable = Renderer.prototype.table;

// Iconos del mismo trazo que `icons.tsx`.
const EXTERNAL_ICON =
  '<svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2.5H3.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V8"/><path d="M8.5 2.5h3v3"/><path d="M11.5 2.5 6.5 7.5"/></svg>';
const COPY_ICON =
  '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="4.5" width="7.5" height="7.5" rx="1.2"/><path d="M9.5 4.5V3.2A1.2 1.2 0 0 0 8.3 2H3.2A1.2 1.2 0 0 0 2 3.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3"/></svg>';

// El texto viene de un modelo, que puede repetir contenido de una web o un archivo: es un dato.
// Ningún HTML suyo llega a la página, y ninguna imagen se descarga.
const marked = new Marked({
  async: false,
  gfm: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    image({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (!SAFE_LINK.test(href)) return label;
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(href)}"${titleAttr}>${label}${EXTERNAL_ICON}</a>`;
    },
    code({ text, lang }) {
      const name = (lang ?? "").split(/\s+/)[0];
      if (name === "mermaid") {
        const escaped = escapeHtml(text);
        return `<div class="mermaid-block" data-mermaid="${escaped}"><pre><code>${escaped}</code></pre></div>\n`;
      }
      const language = name === "ts" ? "typescript" : name === "sh" ? "bash" : name;
      const body = hljs.getLanguage(language)
        ? hljs.highlight(text, { language }).value
        : escapeHtml(text);
      // El botón lo atiende `Transcript.tsx`: copia el texto del `pre` de su bloque.
      return (
        `<div class="md-code"><div class="md-code-head"><span>${escapeHtml(name || "código")}</span>` +
        `<button type="button" class="md-code-copy" data-copy-code aria-label="Copiar código" title="Copiar código">${COPY_ICON}</button></div>` +
        `<pre><code>${body}</code></pre></div>\n`
      );
    },
    table(token) {
      // La tabla de siempre, dentro de una caja que se desplaza si no cabe.
      return `<div class="md-table">${defaultTable.call(this, token)}</div>\n`;
    },
  },
});

/** Parte el texto en bloques por líneas en blanco, sin cortar un bloque de código. */
export function splitBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current = "";
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && line.trim() === "") {
      if (current) blocks.push(current);
      current = "";
    } else {
      current += `${current ? "\n" : ""}${line}`;
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

export function parseBlock(block: string): string {
  return marked.parse(block) as string;
}

/** Un análisis que recuerda los bloques ya cerrados. Solo el último puede cambiar. */
export class IncrementalMarkdown {
  private closed: string[] = [];
  private html: string[] = [];

  constructor(private readonly parse: (block: string) => string = parseBlock) {}

  render(text: string): string {
    const blocks = splitBlocks(text);
    const last = blocks.length - 1;
    let same = 0;
    while (same < last && same < this.closed.length && this.closed[same] === blocks[same]) same++;
    this.closed.length = same;
    this.html.length = same;
    for (let i = same; i < last; i++) {
      this.closed.push(blocks[i]);
      this.html.push(this.parse(blocks[i]));
    }
    const open = last >= 0 ? this.parse(blocks[last]) : "";
    return this.html.join("") + open;
  }
}
