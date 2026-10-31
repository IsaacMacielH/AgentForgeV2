import { useCallback, useRef, useState } from "react";
import { Plus } from "../components/Icons";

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
      onRatio(Math.min(0.75, Math.max(0.32, r)));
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
