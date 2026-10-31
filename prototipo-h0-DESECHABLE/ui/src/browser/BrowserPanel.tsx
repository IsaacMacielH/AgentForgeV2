import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { Back, Close, Expand, Plus, Reload } from "../components/Icons";
import { onMenuOpenChange } from "../components/menus";

export const DEFAULT_URL = "https://github.com/tauri-apps/tauri";

type Box = { x: number; y: number; w: number; h: number };

const overlaps = (a: DOMRect, b: Box) => a.left < b.x + b.w && a.right > b.x && a.top < b.y + b.h && a.bottom > b.y;

function normalize(input: string): string {
  const t = input.trim();
  if (/^[a-z]+:/i.test(t)) return t;
  return /^localhost|^127\./.test(t) ? `http://${t}` : `https://${t}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

export function BrowserPanel({ url = DEFAULT_URL, onClose }: { url?: string; onClose: () => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState(url);
  const [current, setCurrent] = useState(url);
  const [menuHidden, setMenuHidden] = useState(false);

  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    const box = (): Box => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    };

    let alive = true;
    let opened = false;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (opened) void invoke("panel_set_bounds", box()).catch(() => {});
      });
    };

    void invoke("panel_open", { url, ...box() }).then(() => {
      opened = true;
      if (alive) sync();
      else void invoke("panel_close").catch(() => {});
    }).catch((e) => console.error("panel:", e));

    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener("resize", sync);

    const offUrl = listen<string>("panel-url", (e) => {
      setAddress(e.payload);
      setCurrent(e.payload);
    });
    const offMenu = onMenuOpenChange((rect) => {
      const hide = rect !== null && overlaps(rect, box());
      setMenuHidden(hide);
      if (opened) void invoke(hide ? "panel_hide" : "panel_show").catch(() => {});
    });

    return () => {
      alive = false;
      ro.disconnect();
      window.removeEventListener("resize", sync);
      cancelAnimationFrame(frame);
      offMenu();
      void offUrl.then((off) => off());
      if (opened) void invoke("panel_close").catch(() => {});
    };
  }, [url]);

  return (
    <section aria-label="Navegador" className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 flex-none items-center gap-0.5 bg-sidebar px-1.5">
        <div className="flex h-7 max-w-60 items-center gap-2 rounded-lg bg-surface pr-2 pl-2.5 text-[12.5px]">
          <span className="truncate">{hostOf(current)}</span>
          <button aria-label="Cerrar pestaña" onClick={onClose} className="flex size-[18px] flex-none items-center justify-center text-faint"><Close size={9} /></button>
        </div>
        <button aria-label="Nueva pestaña" className="icon-btn size-7 text-secondary"><Plus size={12} /></button>
        <span className="flex-1" />
        <button aria-label="Maximizar panel" className="icon-btn size-7 text-secondary"><Expand /></button>
      </div>
      <div className="flex h-10 flex-none items-center gap-1 border-b border-elevated px-2">
        <button aria-label="Atrás" data-testid="panel-back" onClick={() => void invoke("panel_back")} className="icon-btn size-7 text-secondary"><Back /></button>
        <button aria-label="Recargar" data-testid="panel-reload" onClick={() => void invoke("panel_reload")} className="icon-btn size-7 text-secondary"><Reload /></button>
        <label htmlFor="url" className="sr-only">Dirección</label>
        <input
          id="url"
          data-testid="panel-url"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void invoke("panel_navigate", { url: normalize(address) });
          }}
          className="h-7 min-w-0 flex-1 rounded-lg border border-line bg-sidebar px-2.5 text-[12.5px] text-text outline-0"
        />
        <span className="px-1.5 text-xs whitespace-nowrap text-faint">Agente conectado</span>
      </div>
      <div ref={slot} data-testid="panel-slot" data-menu-hidden={menuHidden} className="min-h-0 flex-1 bg-surface" />
    </section>
  );
}
