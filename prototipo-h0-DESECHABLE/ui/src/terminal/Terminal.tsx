import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { send, subscribe } from "../core";
import { b64ToBytes } from "./decode";

export type TerminalInfo = { cols: () => number; rows: () => number; renderer: () => "webgl" | "dom"; text: () => string; term: XTerm };

declare global {
  interface Window {
    __h0Terminal?: TerminalInfo;
  }
}

const THEME = {
  background: "#121315",
  foreground: "#B4B8BD",
  cursor: "#ECEDEE",
  selectionBackground: "#3A3E43",
  black: "#17181A",
  red: "#F2726F",
  green: "#4CC38A",
  yellow: "#E8A33D",
  brightBlack: "#8E9399",
  white: "#ECEDEE",
  brightWhite: "#ECEDEE",
};

export function TerminalView() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};

    void document.fonts.load('12.5px "JetBrains Mono"').finally(() => {
      if (disposed || !host.current) return;
      const term = new XTerm({
        fontFamily: '"JetBrains Mono", Consolas, monospace',
        fontSize: 12.5,
        scrollback: 5000,
        cursorBlink: false,
        theme: THEME,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host.current);

      let renderer: "webgl" | "dom" = "dom";
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          console.warn("terminal: contexto WebGL perdido, sigue con el DOM");
          webgl.dispose();
          renderer = "dom";
        });
        term.loadAddon(webgl);
        renderer = "webgl";
      } catch (e) {
        console.warn("terminal: WebGL no disponible", e);
      }

      window.__h0Terminal = {
        cols: () => term.cols,
        rows: () => term.rows,
        renderer: () => renderer,
        text: () => {
          const b = term.buffer.active;
          const lines: string[] = [];
          for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
          return lines.join("\n");
        },
        term,
      };

      const off = subscribe((m) => {
        if (m.t === "pty_data") term.write(b64ToBytes(m.data_b64));
      });
      const input = term.onData((data) => void send({ t: "pty_input", data }));

      fit.fit();
      void send({ t: "pty_open", cols: term.cols, rows: term.rows });

      let last = `${term.cols}x${term.rows}`;
      let frame = 0;
      const ro = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          fit.fit();
          const now = `${term.cols}x${term.rows}`;
          if (now !== last) {
            last = now;
            void send({ t: "pty_resize", cols: term.cols, rows: term.rows });
          }
        });
      });
      ro.observe(host.current);

      cleanup = () => {
        ro.disconnect();
        cancelAnimationFrame(frame);
        off();
        input.dispose();
        term.dispose();
        delete window.__h0Terminal;
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <div ref={host} data-testid="terminal" className="h-full w-full px-3 py-2.5" />;
}
