// Markdown incremental: solo se vuelve a analizar el último bloque de un texto que crece.
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import { Marked } from "marked";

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
      return `<a href="${escapeHtml(href)}"${titleAttr}>${label}</a>`;
    },
    code({ text, lang }) {
      const name = (lang ?? "").split(/\s+/)[0];
      const language = name === "ts" ? "typescript" : name === "sh" ? "bash" : name;
      const body = hljs.getLanguage(language)
        ? hljs.highlight(text, { language }).value
        : escapeHtml(text);
      return `<pre><code>${body}</code></pre>\n`;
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
