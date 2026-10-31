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

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// El resaltado es caro: solo se aplica a bloques de código cerrados.
function makeParser(highlight: boolean) {
  return new Marked({
    gfm: true,
    renderer: {
      // El HTML crudo del agente se muestra como texto.
      html: ({ text }) => escapeHtml(text),
      code: ({ text, lang }) => {
        const body = highlight && lang && hljs.getLanguage(lang)
          ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
          : escapeHtml(text);
        return `<pre><code>${body}</code></pre>`;
      },
    },
  });
}

const closedParser = makeParser(true);
const openParser = makeParser(false);

export type Block = { source: string; html: string; closed: boolean };

/** Parte el texto en bloques por líneas en blanco, fuera de bloques de código. */
export function splitBlocks(text: string): { source: string; open: boolean }[] {
  const out: { source: string; open: boolean }[] = [];
  let start = 0;
  let inFence = false;
  let i = 0;
  while (i < text.length) {
    const end = text.indexOf("\n", i);
    const lineEnd = end === -1 ? text.length : end;
    if (text.startsWith("```", i)) inFence = !inFence;
    if (!inFence && end !== -1 && text[end + 1] === "\n") {
      out.push({ source: text.slice(start, lineEnd), open: false });
      start = end + 2;
      i = start;
      continue;
    }
    i = lineEnd + 1;
  }
  if (start < text.length) out.push({ source: text.slice(start), open: true });
  return out;
}

export type ParseFn = (source: string, closed: boolean) => string;

export const defaultParse: ParseFn = (source, closed) =>
  (closed ? closedParser : openParser).parse(source, { async: false });

/** Conserva los bloques cerrados: solo se vuelve a analizar el último. */
export class IncrementalMarkdown {
  blocks: Block[] = [];

  constructor(private parse: ParseFn = defaultParse) {}

  update(text: string, done: boolean): Block[] {
    const split = splitBlocks(text);
    const next: Block[] = [];
    split.forEach((b, i) => {
      const closed = !b.open || done;
      const prev = this.blocks[i];
      if (prev && prev.closed && prev.source === b.source) next.push(prev);
      else next.push({ source: b.source, closed, html: this.parse(b.source, closed) });
    });
    this.blocks = next;
    return next;
  }
}
