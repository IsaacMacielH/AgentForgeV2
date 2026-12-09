import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { type ILink, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { send } from "./core";
import { localUrls } from "./devServers";
import type { TerminalInfo } from "./generated/TerminalInfo";
import { onThemeChange, themeColor } from "./theme/theme";
import { Button } from "./ui/Button";

type Live = {
  term: Terminal;
  fit: FitAddon;
  element: HTMLDivElement;
  /** Hasta traer lo guardado, lo que llega ya está incluido en ello. */
  loaded: boolean;
  /** Abre una dirección local en el navegador: la pone el panel que la muestra. */
  openUrl?: (url: string) => void;
  /** Si la primera dirección local de la salida se abre sola. */
  autoOpen: boolean;
  /** Si ya se abrió: una sola vez por terminal. */
  autoOpened: boolean;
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

/** Con `autoOpen`, abre la primera dirección local de las líneas ya terminadas, una sola vez. */
function checkAutoOpen(entry: Live) {
  if (!entry.autoOpen || entry.autoOpened || !entry.openUrl) return;
  const buffer = entry.term.buffer.active;
  // La línea del cursor puede estar a medias: una dirección partida entre dos escrituras no cuenta.
  const end = buffer.baseY + buffer.cursorY;
  for (let index = 0; index < end; index++) {
    const text = buffer.getLine(index)?.translateToString(true) ?? "";
    const [url] = localUrls(text);
    if (url) {
      entry.autoOpened = true;
      entry.openUrl(url);
      return;
    }
  }
}

/** Lo que el núcleo dice que salió por una terminal. */
export function writeTerminal(id: string, data: string) {
  const entry = live.get(id);
  if (entry?.loaded) entry.term.write(decode(data), () => checkAutoOpen(entry));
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
  const entry: Live = { term, fit, element, loaded: false, autoOpen: false, autoOpened: false };
  live.set(id, entry);
  // Las direcciones locales de cada línea son enlaces que abren el navegador.
  term.registerLinkProvider({
    provideLinks(y, callback) {
      const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const links: ILink[] = [];
      let from = 0;
      for (const url of localUrls(text)) {
        const start = text.indexOf(url, from);
        if (start < 0) continue;
        from = start + url.length;
        links.push({
          range: { start: { x: start + 1, y }, end: { x: start + url.length, y } },
          text: url,
          activate: () => entry.openUrl?.(url),
        });
      }
      callback(links.length > 0 ? links : undefined);
    },
  });
  void send({ type: "get_terminal_output", terminal: id }).then((result) => {
    if (result.type === "terminal_output") term.write(decode(result.data), () => checkAutoOpen(entry));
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
  onOpenUrl,
  autoOpen,
}: {
  id: string | undefined;
  info: TerminalInfo | undefined;
  onReopen: () => void;
  /** Abre una dirección local de la salida en el navegador. */
  onOpenUrl: (url: string) => void;
  /** Si la primera dirección local de la salida se abre sola, una vez por terminal. */
  autoOpen: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  // La orden preparada ya escrita o descartada en esta terminal: no se vuelve a ofrecer (PP-08).
  const [dismissed, setDismissed] = useState<string | null>(null);
  const exists = id !== undefined && info !== undefined;
  const openUrl = useRef(onOpenUrl);
  openUrl.current = onOpenUrl;

  useEffect(() => {
    if (!exists || !id) return;
    const target = host.current;
    if (!target) return;
    const entry = ensure(id);
    entry.openUrl = (url) => openUrl.current(url);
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
      entry.openUrl = undefined;
    };
  }, [exists, id]);

  useEffect(() => {
    if (!exists || !id) return;
    const entry = live.get(id);
    if (!entry) return;
    entry.autoOpen = autoOpen;
    checkAutoOpen(entry);
  }, [exists, id, autoOpen]);

  const orden =
    info?.orden_sugerida && info.state.estado === "running" && dismissed !== `${id}:${info.orden_sugerida}`
      ? info.orden_sugerida
      : null;
  const escribirOrden = () => {
    if (!id || !info?.orden_sugerida) return;
    // Sin CR: la orden queda escrita y es la persona quien pulsa Enter cuando ve el prompt listo.
    void send({ type: "terminal_input", terminal: id, data: info.orden_sugerida });
    live.get(id)?.term.focus();
    setDismissed(`${id}:${info.orden_sugerida}`);
  };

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
      {orden && (
        <div
          data-testid="tui-suggested-command"
          className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 text-sm text-secondary-foreground"
        >
          <span className="min-w-0 flex-1 truncate">
            Orden preparada: <code className="font-mono text-foreground">{orden}</code>
          </span>
          <Button data-testid="tui-suggested-write" onClick={escribirOrden}>
            Escribir en terminal
          </Button>
          <Button data-testid="tui-suggested-dismiss" onClick={() => setDismissed(`${id}:${orden}`)}>
            Descartar
          </Button>
        </div>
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
