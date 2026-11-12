import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { send } from "./core";
import type { TerminalInfo } from "./generated/TerminalInfo";
import { onThemeChange, themeColor } from "./theme/theme";
import { Button } from "./ui/Button";

type Live = {
  term: Terminal;
  fit: FitAddon;
  element: HTMLDivElement;
  /** Hasta traer lo guardado, lo que llega ya está incluido en ello. */
  loaded: boolean;
};

// Las terminales sobreviven a mover paneles y a cambiar de conversación: React solo las coloca.
const live = new Map<string, Live>();

/** Los colores de la terminal, resueltos del tema: xterm no lee CSS. */
function terminalTheme() {
  return {
    background: themeColor("--background"),
    foreground: themeColor("--foreground"),
    cursor: themeColor("--foreground"),
    selectionBackground: themeColor("--editor-selection-background"),
  };
}

// Al cambiar de tema o de preset, las terminales abiertas toman los colores nuevos.
onThemeChange(() => {
  const theme = terminalTheme();
  for (const { term } of live.values()) term.options.theme = theme;
});

function decode(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}

/** Lo que el núcleo dice que salió por una terminal. */
export function writeTerminal(id: string, data: string) {
  const entry = live.get(id);
  if (entry?.loaded) entry.term.write(decode(data));
}

export function disposeTerminal(id: string) {
  live.get(id)?.term.dispose();
  live.delete(id);
}

function ensure(id: string): Live {
  const known = live.get(id);
  if (known) return known;
  const element = document.createElement("div");
  element.className = "h-full w-full";
  // Fuente y colores del tema (tokens.md: terminal en mono de 13 px). xterm no lee CSS: van resueltos.
  const term = new Terminal({
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    theme: terminalTheme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(element);
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {
    // Sin WebGL, su renderizador normal.
  }
  term.onData((data) => {
    void send({ type: "terminal_input", terminal: id, data });
  });
  const entry: Live = { term, fit, element, loaded: false };
  live.set(id, entry);
  void send({ type: "get_terminal_output", terminal: id }).then((result) => {
    if (result.type === "terminal_output") term.write(decode(result.data));
    entry.loaded = true;
  });
  return entry;
}

/** Lo que muestra una terminal, para las pruebas de aceptación: WebGL no deja nada en el DOM. */
function terminalText(id: string): string {
  const term = live.get(id)?.term;
  if (!term) return "";
  const buffer = term.buffer.active;
  // Una línea que xterm parte por el ancho sigue a la anterior: el programa no escribió un salto ahí.
  const lines: string[] = [];
  for (let index = 0; index < buffer.length; index++) {
    const line = buffer.getLine(index);
    const text = line?.translateToString(true) ?? "";
    if (line?.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join("\n");
}

(window as unknown as { __afTerminalText: typeof terminalText }).__afTerminalText = terminalText;

export function TerminalPanel({
  id,
  info,
  onReopen,
}: {
  id: string | undefined;
  info: TerminalInfo | undefined;
  onReopen: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const exists = id !== undefined && info !== undefined;

  useEffect(() => {
    if (!exists || !id) return;
    const target = host.current;
    if (!target) return;
    const entry = ensure(id);
    target.appendChild(entry.element);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = "";
    const fit = () => {
      if (target.clientWidth === 0 || target.clientHeight === 0) return;
      entry.fit.fit();
      const size = `${entry.term.cols}x${entry.term.rows}`;
      if (size === last) return;
      last = size;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void send({
          type: "resize_terminal",
          terminal: id,
          cols: entry.term.cols,
          rows: entry.term.rows,
        });
      }, 60);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(target);
    fit();
    entry.term.focus();
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
      entry.element.remove();
    };
  }, [exists, id]);

  if (!exists) {
    return (
      <div
        data-testid="terminal-gone"
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-base text-secondary-foreground"
      >
        <p>Esta terminal ya no existe: se cerró con el núcleo.</p>
        <Button data-testid="terminal-reopen" onClick={onReopen}>
          Abrir otra
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="terminal" data-terminal={id}>
      {/* Cabecera con el nombre de la terminal (45-panel-terminal.png). */}
      <header className="flex h-10 shrink-0 items-center border-b border-border px-3">
        <h3 className="axes-ui min-w-0 truncate text-base font-semibold text-foreground">{info.titulo}</h3>
      </header>
      {info.aviso && (
        <p data-testid="terminal-notice" className="border-b border-border px-3 py-1.5 text-sm text-secondary-foreground">
          {info.aviso}
        </p>
      )}
      <div ref={host} className="min-h-0 flex-1 overflow-hidden px-3 pt-2" />
      {info.state.estado === "exited" && (
        <p data-testid="terminal-exited" className="border-t border-border px-3 py-1.5 text-sm text-secondary-foreground">
          Terminó{info.state.code === null ? "" : ` con código ${info.state.code}`}.
        </p>
      )}
    </div>
  );
}
