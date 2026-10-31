import { useEffect, useLayoutEffect, useRef } from "react";
import { Check, ProviderMark } from "./Icons";
import { PERMISSION_MODES, PRESETS, PROVIDERS } from "../fixtures";

const listeners = new Set<(rect: DOMRect | null) => void>();

/** Avisa del rectángulo del menú abierto, o null al cerrarse. El panel de navegador se oculta si lo toca. */
export function onMenuOpenChange(l: (rect: DOMRect | null) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function Popover({ onClose, className = "", children }: { onClose: () => void; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect() ?? null;
    for (const l of listeners) l(rect);
    return () => {
      for (const l of listeners) l(null);
    };
  }, []);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div ref={ref} role="menu" className={`absolute z-20 rounded-card border border-strong bg-surface p-1.5 shadow-lg ${className}`}>
      {children}
    </div>
  );
}

export function ModeMenu({ mode, onPick, onClose }: { mode: string; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Popover onClose={onClose} className="right-0 bottom-full mb-2 w-[400px]">
      {PERMISSION_MODES.map((m) => (
        <button
          key={m.id}
          role="menuitem"
          data-testid={`mode-${m.id}`}
          onClick={() => onPick(m.id)}
          className={`control flex w-full items-center rounded-lg px-2.5 py-[7px] text-left ${"danger" in m ? "mt-1.5 border-t border-line" : ""} ${m.id === mode ? "bg-elevated" : ""}`}
        >
          <span className="flex flex-1 flex-col">
            <span className={`font-medium ${"danger" in m ? "text-danger" : ""}`}>{m.name}</span>
            <span className="text-[12.5px] text-secondary">{m.desc}</span>
          </span>
          {m.id === mode && <Check />}
        </button>
      ))}
    </Popover>
  );
}

export function AgentMenu({ onClose }: { onClose: () => void }) {
  return (
    <Popover onClose={onClose} className="bottom-full left-0 mb-2 w-[400px]">
      <div className="px-2.5 pt-1 pb-1 text-xs text-faint">Presets</div>
      {PRESETS.map((p, i) => (
        <button key={p.name} role="menuitem" onClick={onClose} className={`control flex h-[34px] w-full items-center gap-2 rounded-lg px-2.5 text-left ${i === 0 ? "bg-elevated" : ""}`}>
          <ProviderMark letter={p.letter} color={p.color} />
          <span className="flex-1 font-medium">{p.name}</span>
          <span className="text-[12.5px] text-secondary">{p.detail}</span>
        </button>
      ))}
      <div className="mt-1.5 border-t border-line px-2.5 pt-2 pb-1 text-xs text-faint">Proveedores</div>
      {PROVIDERS.map((p) => (
        <button key={p.name} role="menuitem" onClick={onClose} className="control flex h-[34px] w-full items-center gap-2 rounded-lg px-2.5 text-left">
          <ProviderMark letter={p.letter} color={p.color} />
          <span className="flex-1 font-medium">{p.name}</span>
          <span className={`text-[12.5px] ${p.attention ? "text-attention" : "text-secondary"}`}>{p.state}</span>
        </button>
      ))}
    </Popover>
  );
}
