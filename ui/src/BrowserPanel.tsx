import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import {
  type Bounds,
  browserHistory,
  browserMemory,
  browserNavigate,
  browserOpen,
  browserPlace,
} from "./core";
import type { Panel } from "./layout";

const START = "about:blank";
/** Lo que se dibuja encima: la WebView del navegador es una ventana hermana y lo taparía. */
const OVERLAYS = '[role="dialog"], [role="menu"], [data-testid="agent-panel"], [data-testid="work-mode-panel"]';

type TabState = { tab: string; url: string; title: string | null; loading: boolean };

/** Lo que escribes en la barra: sin esquema, `http` para lo local y `https` para lo demás. */
export function addressOf(text: string): string {
  const value = text.trim();
  if (!value) return START;
  // «localhost:5173» no lleva esquema: el puerto también va tras dos puntos.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^(about|javascript|data|mailto):/i.test(value)) {
    return value;
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(value);
  return `${local ? "http" : "https"}://${value}`;
}

function boundsOf(element: HTMLElement): Bounds {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

function covered(rect: DOMRect): boolean {
  return [...document.querySelectorAll(OVERLAYS)].some((overlay) => {
    const other = overlay.getBoundingClientRect();
    return (
      other.width > 0 &&
      other.left < rect.right &&
      other.right > rect.left &&
      other.top < rect.bottom &&
      other.bottom > rect.top
    );
  });
}

const tool = "rounded-lg px-2 py-1 text-secondary-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50";

export function BrowserPanel({ panel, onUrl }: { panel: Panel; onUrl: (url: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<TabState>({
    tab: panel.id,
    url: panel.url ?? START,
    title: null,
    loading: false,
  });
  const [address, setAddress] = useState(panel.url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [memory, setMemory] = useState<number | null>(null);

  // Lo que gasta el navegador entero: todas sus pestañas comparten procesos.
  useEffect(() => {
    const read = () => void browserMemory().then(setMemory, () => setMemory(null));
    read();
    const timer = setInterval(read, 5000);
    return () => clearInterval(timer);
  }, []);
  const editing = useRef(false);
  /** Lo que se pida antes de que exista la pestaña espera a que se cree. */
  const ready = useRef<Promise<unknown>>(Promise.resolve());
  const lastUrl = useRef(panel.url);
  const reportUrl = useRef(onUrl);
  reportUrl.current = onUrl;

  // Se abre, o se vuelve a mostrar, al montar; se oculta al desmontar. Cerrar el panel la cierra.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let last = "";
    let alive = true;
    const place = () => {
      if (!alive) return;
      const bounds = boundsOf(element);
      const show = !covered(element.getBoundingClientRect());
      const key = `${show}:${bounds.x}:${bounds.y}:${bounds.w}:${bounds.h}`;
      if (key === last) return;
      last = key;
      void browserPlace(panel.id, bounds, show).catch(() => {});
    };
    ready.current = browserPlace(panel.id, boundsOf(element), true).catch(() =>
      browserOpen(panel.id, panel.url ?? START, boundsOf(element)).catch((reason) =>
        setError(String(reason)),
      ),
    );
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    // Los menús y los diálogos no avisan al abrirse: se mira cada poco.
    const timer = setInterval(place, 250);
    return () => {
      alive = false;
      observer.disconnect();
      window.removeEventListener("resize", place);
      clearInterval(timer);
      void browserPlace(panel.id, boundsOf(element), false).catch(() => {});
    };
    // La pestaña se abre una vez: su dirección inicial no la vuelve a abrir.
    // biome-ignore lint: solo depende de qué pestaña es.
  }, [panel.id]);

  useEffect(() => {
    const unlisten = listen<TabState>("browser-tab", (event) => {
      if (event.payload.tab !== panel.id) return;
      setState(event.payload);
      if (!editing.current) setAddress(event.payload.url === START ? "" : event.payload.url);
      if (!event.payload.loading && event.payload.url !== lastUrl.current) {
        lastUrl.current = event.payload.url;
        reportUrl.current(event.payload.url);
      }
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [panel.id]);

  const go = (target: string) => {
    setError(null);
    void ready.current
      .then(() => browserNavigate(panel.id, addressOf(target)))
      .catch((reason) => setError(String(reason)));
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="browser" data-tab={panel.id}>
      <form
        className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5 text-base"
        onSubmit={(event) => {
          event.preventDefault();
          editing.current = false;
          go(address);
        }}
      >
        <button type="button" className={tool} aria-label="Atrás" data-testid="browser-back" onClick={() => void browserHistory(panel.id, -1)}>
          ←
        </button>
        <button type="button" className={tool} aria-label="Adelante" data-testid="browser-forward" onClick={() => void browserHistory(panel.id, 1)}>
          →
        </button>
        <button type="button" className={tool} aria-label="Recargar" data-testid="browser-reload" onClick={() => void browserHistory(panel.id, 0)}>
          ↻
        </button>
        <label className="sr-only" htmlFor={`address-${panel.id}`}>
          Dirección
        </label>
        <input
          id={`address-${panel.id}`}
          data-testid="browser-address"
          value={address}
          placeholder="Escribe una dirección"
          spellCheck={false}
          onFocus={() => {
            editing.current = true;
          }}
          onBlur={() => {
            editing.current = false;
          }}
          onChange={(event) => setAddress(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-border bg-card px-2 py-1 font-mono text-sm outline-none focus:border-muted-foreground"
        />
        <span
          data-testid="browser-state"
          data-loading={state.loading}
          className="max-w-[40%] shrink-0 truncate px-1 text-sm text-muted-foreground"
          title={state.title ?? undefined}
        >
          {state.loading ? "Cargando…" : (state.title ?? "")}
        </span>
        {memory !== null && (
          <span
            data-testid="browser-memory"
            className="shrink-0 px-1 text-sm text-muted-foreground tabular-nums"
            title="Memoria privada del navegador, con todas sus pestañas. Las que no se ven se suspenden."
          >
            {memory} MB
          </span>
        )}
      </form>
      {error && (
        <p role="alert" data-testid="browser-error" className="px-3 py-1 text-sm text-error">
          {error}
        </p>
      )}
      {/* Aquí encima va la WebView del navegador: este hueco solo marca su sitio. */}
      <div ref={box} data-testid="browser-view" className="min-h-0 flex-1 bg-background" />
    </div>
  );
}
