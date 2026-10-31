import { useCallback, useRef, useState } from "react";
import { Back, Close, Expand, Plus, Reload } from "../components/Icons";

/** Divisor que se arrastra. Devuelve la fracción del contenedor bajo el puntero. */
function Splitter({ orientation, onRatio }: { orientation: "vertical" | "horizontal"; onRatio: (r: number) => void }) {
  const vertical = orientation === "vertical";
  const ref = useRef<HTMLDivElement>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    e.preventDefault();
    const box = parent.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const r = vertical ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      onRatio(Math.min(0.8, Math.max(0.2, r)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      onPointerDown={onPointerDown}
      className={`relative z-10 flex-none bg-line ${vertical ? "-mx-1 w-[9px] cursor-col-resize border-x-4 border-transparent bg-clip-padding" : "-my-1 h-[9px] cursor-row-resize border-y-4 border-transparent bg-clip-padding"}`}
    />
  );
}

export function BrowserChrome({ slot }: { slot?: React.ReactNode }) {
  return (
    <section aria-label="Navegador" className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 flex-none items-center gap-0.5 bg-sidebar px-1.5">
        <div className="flex h-7 items-center gap-2 rounded-lg bg-surface pr-2 pl-2.5 text-[12.5px]">
          Prueba H0
          <button aria-label="Cerrar pestaña" className="flex size-[18px] items-center justify-center text-faint"><Close size={9} /></button>
        </div>
        <button aria-label="Nueva pestaña" className="icon-btn size-7 text-secondary"><Plus size={12} /></button>
        <span className="flex-1" />
        <button aria-label="Maximizar panel" className="icon-btn size-7 text-secondary"><Expand /></button>
      </div>
      <div className="flex h-10 flex-none items-center gap-1 border-b border-elevated px-2">
        <button aria-label="Atrás" className="icon-btn size-7 text-secondary"><Back /></button>
        <button aria-label="Recargar" className="icon-btn size-7 text-secondary"><Reload /></button>
        <label htmlFor="url" className="sr-only">Dirección</label>
        <input id="url" defaultValue="localhost:1420" className="h-7 min-w-0 flex-1 rounded-lg border border-line bg-sidebar px-2.5 text-[12.5px] text-text outline-0" />
        <span className="px-1.5 text-xs whitespace-nowrap text-faint">Agente conectado</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 bg-surface text-[13px] text-secondary">{slot}</div>
    </section>
  );
}

export function TerminalChrome({ slot }: { slot?: React.ReactNode }) {
  return (
    <section aria-label="Terminal" className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="flex h-9 flex-none items-center gap-0.5 border-b border-elevated px-1.5">
        <div className="flex h-7 items-center rounded-lg bg-surface px-2.5 text-[12.5px]">PowerShell</div>
        <button aria-label="Nueva terminal" className="icon-btn size-7 text-secondary"><Plus size={12} /></button>
        <span className="flex-1" />
        <button disabled title="Llega en H6" className="h-7 px-2 text-[12.5px] text-faint">Abrir la TUI de Claude</button>
      </div>
      <div className="min-h-0 flex-1">{slot}</div>
    </section>
  );
}

type Props = {
  chat: React.ReactNode;
  browser: React.ReactNode | null;
  terminal: React.ReactNode | null;
};

export function Canvas({ chat, browser, terminal }: Props) {
  const [chatRatio, setChatRatio] = useState(0.42);
  const [browserRatio, setBrowserRatio] = useState(0.58);
  const setChat = useCallback((r: number) => setChatRatio(r), []);
  const setBrowser = useCallback((r: number) => setBrowserRatio(r), []);
  return (
    <div data-testid="screen-canvas" className="flex min-h-0 flex-1">
      <div className="min-w-0" style={{ flexBasis: `${chatRatio * 100}%`, flexGrow: 0, flexShrink: 0 }}>{chat}</div>
      <Splitter orientation="vertical" onRatio={setChat} />
      <div className="flex min-w-0 flex-1 flex-col bg-canvas">
        {browser && <div className="min-h-0" style={terminal ? { flexBasis: `${browserRatio * 100}%`, flexGrow: 0, flexShrink: 0 } : { flex: 1 }}>{browser}</div>}
        {browser && terminal && <Splitter orientation="horizontal" onRatio={setBrowser} />}
        {terminal && <div className="min-h-0 flex-1">{terminal}</div>}
      </div>
    </div>
  );
}
