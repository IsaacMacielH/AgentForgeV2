import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { type AnnotateState, formatAnnotation } from "./annotation";
import {
  addVisit,
  loadVisits,
  removeVisit,
  saveVisits,
  stepZoom,
  suggestVisits,
  type Visit,
} from "./browserHistory";
import {
  type Bounds,
  browserAnnotatePoll,
  browserAnnotateStart,
  browserAnnotateStop,
  browserClear,
  browserColorScheme,
  browserEmulate,
  browserHardReload,
  browserHistory,
  browserMemory,
  browserNavigate,
  browserOpen,
  browserPlace,
  browserZoom,
  send,
} from "./core";
import { insertIntoComposer } from "./composerBus";
import { DEVICES, type DeviceChoice, parsePixels, sizeOf } from "./devices";
import { serverUrl, splitServers } from "./devServers";
import type { ServidorLocal } from "./generated/ServidorLocal";
import {
  IconAdsClick,
  IconArrowBack,
  IconArrowForward,
  IconClose,
  IconMore,
  IconPhone,
  IconPlus,
  IconRefresh,
  IconRemove,
  IconSync,
} from "./icons";
import type { Panel } from "./layout";
import { Button } from "./ui/Button";
import { TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Menu } from "./ui/Menu";
import { Popover } from "./ui/Popover";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";
import { useToast } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";

const START = "about:blank";
/** Lo que se dibuja encima: la WebView del navegador es una ventana hermana y lo taparía. */
const OVERLAYS = '[role="dialog"], [role="menu"], [data-testid="agent-panel"], [data-testid="work-mode-panel"]';

type TabState = { tab: string; url: string; title: string | null; loading: boolean };
/** El tema que ve la página: el del sistema o uno forzado. */
type Scheme = "system" | "light" | "dark";
const DEVICE_OPTIONS = [
  { value: "panel", label: "Tamaño del panel" },
  ...DEVICES.map((device) => ({ value: device.id, label: device.label })),
  { value: "custom", label: "A medida" },
];
const SCHEME_OPTIONS: { value: Scheme; label: string }[] = [
  { value: "system", label: "Sistema" },
  { value: "light", label: "Claro" },
  { value: "dark", label: "Oscuro" },
];
const TOOL_OPTIONS: { value: "element" | "region"; label: string }[] = [
  { value: "element", label: "Elemento" },
  { value: "region", label: "Región" },
];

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

/** Una fila de la lista: `localhost:<puerto>` y, en tenue, el proceso. */
function ServerRow({ server, onOpen }: { server: ServidorLocal; onOpen: (url: string) => void }) {
  return (
    <button
      type="button"
      data-testid="dev-server"
      data-port={server.puerto}
      title={server.carpeta ?? undefined}
      onClick={() => onOpen(serverUrl(server))}
      className="flex h-8 w-full cursor-default items-center gap-2 rounded-md px-2.5 text-left text-base text-foreground hover:bg-secondary focus-visible:bg-secondary"
    >
      <span className="shrink-0 tabular-nums">localhost:{server.puerto}</span>
      <span className="min-w-0 truncate text-sm text-muted-foreground">{server.proceso}</span>
    </button>
  );
}

export function BrowserPanel({
  panel,
  conversation,
  espacio,
  onUrl,
}: {
  panel: Panel;
  /** La conversación actual: sus carpetas separan los servidores del proyecto, y a su compositor van las
      anotaciones. */
  conversation: string;
  /** El proyecto de la conversación: las direcciones visitadas se recuerdan por proyecto. */
  espacio: string;
  onUrl: (url: string) => void;
}) {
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
  const [zoom, setZoom] = useState(100);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [active, setActive] = useState(-1);
  const toast = useToast();
  const espacioRef = useRef(espacio);
  espacioRef.current = espacio;
  // Tamaño y tema: son de la pestaña, no se guardan entre sesiones.
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [device, setDevice] = useState<DeviceChoice>({ kind: "panel" });
  const [picked, setPicked] = useState("panel");
  const [customWidth, setCustomWidth] = useState("");
  const [customHeight, setCustomHeight] = useState("");
  const [scheme, setScheme] = useState<Scheme>("system");
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const schemeRef = useRef(scheme);
  schemeRef.current = scheme;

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
  // En blanco, la WebView se oculta y en su hueco se pinta la lista de servidores.
  const blank = state.url === START;
  const blankRef = useRef(blank);
  blankRef.current = blank;
  const placeRef = useRef<() => void>(() => {});

  // Anotar: se señala en la página y se escribe la nota en una fila bajo la barra, nunca encima de la
  // WebView, que taparía cualquier cosa que se pintara sobre su hueco.
  const [annotate, setAnnotate] = useState<AnnotateState>({ step: "off" });
  const [note, setNote] = useState("");
  const annotatingRef = useRef(false);
  annotatingRef.current = annotate.step !== "off";
  /** Cada vez que se pone la capa cuenta uno: lo que responda una vez anterior ya no vale. */
  const attempt = useRef(0);
  /** La capa ya está puesta: antes, preguntar a la página respondería «cancelado». */
  const [armed, setArmed] = useState(false);
  const picking = annotate.step === "picking" && armed;

  // Se abre, o se vuelve a mostrar, al montar; se oculta al desmontar. Cerrar el panel la cierra.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let last = "";
    let alive = true;
    const place = () => {
      if (!alive) return;
      const bounds = boundsOf(element);
      const show = !blankRef.current && !covered(element.getBoundingClientRect());
      const key = `${show}:${bounds.x}:${bounds.y}:${bounds.w}:${bounds.h}`;
      if (key === last) return;
      last = key;
      void browserPlace(panel.id, bounds, show).catch(() => {});
    };
    placeRef.current = place;
    ready.current = browserPlace(panel.id, boundsOf(element), !blankRef.current).catch(() =>
      browserOpen(panel.id, panel.url ?? START, boundsOf(element)).catch((reason) =>
        setError(String(reason)),
      ),
    );
    // Al crearse otra vez, o al volver a mostrarse, la pestaña recibe el tamaño y el tema elegidos.
    void ready.current
      .then(() =>
        Promise.all([
          browserEmulate(panel.id, sizeOf(deviceRef.current)),
          browserColorScheme(panel.id, schemeRef.current === "system" ? null : schemeRef.current),
        ]),
      )
      .catch(() => {});
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    // Los menús y los diálogos no avisan al abrirse: se mira cada poco.
    const timer = setInterval(place, 250);
    return () => {
      alive = false;
      placeRef.current = () => {};
      observer.disconnect();
      window.removeEventListener("resize", place);
      clearInterval(timer);
      void browserPlace(panel.id, boundsOf(element), false).catch(() => {});
    };
    // La pestaña se abre una vez: su dirección inicial no la vuelve a abrir.
    // biome-ignore lint: solo depende de qué pestaña es.
  }, [panel.id]);

  // Al quedar en blanco, o al dejar de estarlo, la WebView se oculta o vuelve.
  useEffect(() => {
    placeRef.current();
  }, [blank]);

  // Mientras se elige, se pregunta a la página cada 250 ms si ya se señaló algo.
  useEffect(() => {
    if (!picking) return;
    let alive = true;
    let asking = false;
    const timer = setInterval(() => {
      if (asking) return;
      asking = true;
      void browserAnnotatePoll(panel.id)
        .then(
          (annotation) => {
            if (!alive || annotation === null) return;
            setNote("");
            setAnnotate({ step: "noting", annotation });
          },
          (reason) => {
            if (!alive) return;
            const message = String(reason);
            setAnnotate(message === "cancelado" ? { step: "off" } : { step: "error", message });
          },
        )
        .finally(() => {
          asking = false;
        });
    }, 250);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [picking, panel.id]);

  // Al desmontar el panel, la capa de anotar no se queda puesta en la pestaña.
  useEffect(
    () => () => {
      if (annotatingRef.current) void browserAnnotateStop(panel.id).catch(() => {});
    },
    [panel.id],
  );

  const [servers, setServers] = useState<ServidorLocal[] | null>(null);
  const [serversError, setServersError] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const scan = useCallback(() => {
    setServersError(null);
    void send({ type: "list_dev_servers", conversation }).then(
      (result) => {
        if (result.type === "dev_servers") {
          setServers(result.servidores);
        } else if (result.type === "error") {
          setServers(null);
          setServersError(result.message);
        }
      },
      (reason) => {
        setServers(null);
        setServersError(String(reason));
      },
    );
  }, [conversation]);
  useEffect(() => {
    if (blank) scan();
  }, [blank, scan]);
  const { project, others } = splitServers(servers ?? []);

  useEffect(() => {
    const unlisten = listen<TabState>("browser-tab", (event) => {
      if (event.payload.tab !== panel.id) return;
      setState(event.payload);
      if (!editing.current) setAddress(event.payload.url === START ? "" : event.payload.url);
      // Cada página que termina de cargar se recuerda, con su título o, sin él, su dirección.
      if (!event.payload.loading && event.payload.url !== START) {
        const { url, title } = event.payload;
        saveVisits(
          espacioRef.current,
          addVisit(loadVisits(espacioRef.current), { url, title: title || url, at: Date.now() }),
        );
      }
      if (!event.payload.loading && event.payload.url !== lastUrl.current) {
        lastUrl.current = event.payload.url;
        reportUrl.current(event.payload.url);
        // Un tema forzado se reaplica en cada página nueva, por si la navegación lo perdió.
        if (schemeRef.current !== "system") {
          void browserColorScheme(panel.id, schemeRef.current).catch(() => {});
        }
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

  const changeZoom = (percent: number) => {
    setZoom(percent);
    setError(null);
    void ready.current
      .then(() => browserZoom(panel.id, percent / 100))
      .catch((reason) => setError(String(reason)));
  };

  // Sugerencias: con el foco en la dirección, las visitas que coinciden con lo escrito.
  const openSuggestions = () => {
    setVisits(loadVisits(espacio));
    setActive(-1);
    setSuggesting(true);
  };
  const suggestions = suggesting ? suggestVisits(visits, address) : [];
  const suggestionsOpen = suggestions.length > 0;
  const activeRow = active < suggestions.length ? active : -1;
  const pick = (url: string) => {
    setSuggesting(false);
    editing.current = false;
    setAddress(url);
    go(url);
  };
  const forget = (url: string) => {
    const next = removeVisit(loadVisits(espacio), url);
    saveVisits(espacio, next);
    setVisits(next);
    setActive(-1);
  };

  const emulate = (choice: DeviceChoice) => {
    setDevice(choice);
    setError(null);
    void ready.current
      .then(() => browserEmulate(panel.id, sizeOf(choice)))
      .catch((reason) => setError(String(reason)));
  };

  const pickDevice = (value: string) => {
    setPicked(value);
    if (value === "custom") {
      // La medida libre empieza con el tamaño que hay, y se pide con «Aplicar».
      const size = sizeOf(device);
      if (size) {
        setCustomWidth(String(size.width));
        setCustomHeight(String(size.height));
      }
      return;
    }
    emulate(value === "panel" ? { kind: "panel" } : { kind: "preset", id: value });
  };

  const applyCustom = () => {
    const width = parsePixels(customWidth);
    const height = parsePixels(customHeight);
    if (width === null || height === null) {
      setError("El ancho y el alto deben ser números enteros entre 200 y 4000 píxeles");
      return;
    }
    emulate({ kind: "custom", width, height });
  };

  const changeScheme = (next: Scheme) => {
    setScheme(next);
    setError(null);
    void ready.current
      .then(() => browserColorScheme(panel.id, next === "system" ? null : next))
      .catch((reason) => setError(String(reason)));
  };

  const emulated = sizeOf(device);

  const hardReload = () => {
    setError(null);
    void browserHardReload(panel.id).catch((reason) => setError(String(reason)));
  };

  const clear = (what: "cookies" | "cache") => {
    void browserClear(panel.id, what).then(
      () => toast({ title: what === "cookies" ? "Cookies borradas" : "Caché borrada", tone: "success" }),
      (reason) =>
        toast({
          title: what === "cookies" ? "No se pudieron borrar las cookies" : "No se pudo borrar la caché",
          description: String(reason),
          tone: "error",
        }),
    );
  };

  const startAnnotating = (tool: "element" | "region") => {
    const id = ++attempt.current;
    annotatingRef.current = true;
    setArmed(false);
    setNote("");
    setAnnotate({ step: "picking", tool });
    void ready.current
      .then(() => browserAnnotateStart(panel.id, tool))
      .then(
        () => {
          if (attempt.current === id) setArmed(true);
          // Se canceló mientras se ponía: no se deja la capa en la página.
          else if (!annotatingRef.current) void browserAnnotateStop(panel.id).catch(() => {});
        },
        (reason) => {
          if (attempt.current === id) setAnnotate({ step: "error", message: String(reason) });
        },
      );
  };

  const stopAnnotating = () => {
    attempt.current++;
    annotatingRef.current = false;
    setArmed(false);
    setAnnotate({ step: "off" });
    void browserAnnotateStop(panel.id).catch(() => {});
  };

  const attachAnnotation = () => {
    if (annotate.step !== "noting") return;
    const { annotation } = annotate;
    insertIntoComposer({
      conversation,
      text: formatAnnotation(annotation, note),
      attachments: [annotation.screenshot],
    });
    toast({ title: "Anotación añadida al mensaje", tone: "success" });
    setAnnotate({ step: "off" });
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="browser" data-tab={panel.id}>
      {/* La barra del navegador (46-panel-browser.png): atrás, adelante, recargar y la dirección en píldora. */}
      <form
        className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5 text-base"
        onSubmit={(event) => {
          event.preventDefault();
          editing.current = false;
          setSuggesting(false);
          go(address);
        }}
      >
        <IconButton label="Atrás" data-testid="browser-back" onClick={() => void browserHistory(panel.id, -1)}>
          <IconArrowBack />
        </IconButton>
        <IconButton label="Adelante" data-testid="browser-forward" onClick={() => void browserHistory(panel.id, 1)}>
          <IconArrowForward />
        </IconButton>
        <IconButton label="Recargar" data-testid="browser-reload" onClick={() => void browserHistory(panel.id, 0)}>
          <IconRefresh />
        </IconButton>
        <IconButton label="Recargar sin caché" data-testid="browser-hard-reload" onClick={hardReload}>
          <IconSync />
        </IconButton>
        <label className="sr-only" htmlFor={`address-${panel.id}`}>
          Dirección
        </label>
        <input
          ref={addressInput}
          id={`address-${panel.id}`}
          data-testid="browser-address"
          value={address}
          placeholder="Escribe una dirección"
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={suggestionsOpen}
          aria-controls={suggestionsOpen ? `suggestions-${panel.id}` : undefined}
          aria-activedescendant={activeRow >= 0 ? `suggestion-${panel.id}-${activeRow}` : undefined}
          onFocus={() => {
            editing.current = true;
            openSuggestions();
          }}
          onBlur={() => {
            editing.current = false;
          }}
          onChange={(event) => {
            setAddress(event.target.value);
            setActive(-1);
            if (!suggesting) openSuggestions();
          }}
          onKeyDown={(event) => {
            if (!suggestionsOpen) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const last = suggestions.length - 1;
              if (event.key === "ArrowDown") setActive(activeRow < last ? activeRow + 1 : 0);
              else setActive(activeRow > 0 ? activeRow - 1 : last);
            } else if (event.key === "Enter" && activeRow >= 0) {
              event.preventDefault();
              pick(suggestions[activeRow].url);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setSuggesting(false);
            }
          }}
          className="mx-1 h-7 min-w-0 flex-1 rounded-full bg-muted px-3 text-base text-foreground outline-none placeholder:text-placeholder focus-visible:bg-secondary"
        />
        {suggestionsOpen && (
          <Popover
            label="Direcciones visitadas"
            anchorRef={addressInput}
            onClose={() => setSuggesting(false)}
            width={addressInput.current?.offsetWidth}
            focusFirst={false}
            testId="browser-suggestions"
            className="p-1"
          >
            <ul id={`suggestions-${panel.id}`} role="listbox" aria-label="Direcciones visitadas" className="flex flex-col">
              {suggestions.map((visit, index) => (
                <li
                  key={visit.url}
                  id={`suggestion-${panel.id}-${index}`}
                  role="option"
                  aria-selected={index === activeRow}
                  data-testid="browser-suggestion"
                  data-active={index === activeRow ? "" : undefined}
                  // El foco se queda en la dirección: pulsar una fila no la desenfoca.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(visit.url)}
                  onMouseEnter={() => setActive(index)}
                  className="flex h-10 cursor-default items-center gap-2 rounded-(--nux-radius-menu-item) pr-1 pl-2 data-active:bg-secondary"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-compact text-foreground">{visit.title}</span>
                    <span className="truncate text-sm text-muted-foreground">{visit.url}</span>
                  </span>
                  <IconButton
                    label="Quitar"
                    size={24}
                    tabIndex={-1}
                    data-testid="browser-suggestion-remove"
                    onClick={(event) => {
                      event.stopPropagation();
                      forget(visit.url);
                    }}
                  >
                    <IconClose />
                  </IconButton>
                </li>
              ))}
            </ul>
          </Popover>
        )}
        <IconButton
          label="Reducir"
          data-testid="browser-zoom-out"
          disabled={zoom <= 50}
          onClick={() => changeZoom(stepZoom(zoom, -1))}
        >
          <IconRemove />
        </IconButton>
        <Tooltip content="Volver al 100 %">
          <button
            type="button"
            data-testid="browser-zoom"
            aria-label={`Zoom al ${zoom} %: pulsa para volver al 100 %`}
            onClick={() => changeZoom(100)}
            className="h-7 shrink-0 cursor-default rounded-full px-1.5 text-sm text-secondary-foreground tabular-nums hover:bg-secondary hover:text-foreground"
          >
            {zoom} %
          </button>
        </Tooltip>
        <IconButton
          label="Ampliar"
          data-testid="browser-zoom-in"
          disabled={zoom >= 200}
          onClick={() => changeZoom(stepZoom(zoom, 1))}
        >
          <IconPlus />
        </IconButton>
        <Tooltip content={state.title ?? "Sin título"}>
          <span
            data-testid="browser-state"
            data-loading={state.loading}
            className="max-w-[40%] shrink-0 truncate px-1 text-sm text-muted-foreground"
          >
            {state.loading ? "Cargando…" : (state.title ?? "")}
          </span>
        </Tooltip>
        {memory !== null && (
          <Tooltip content="Memoria privada del navegador, con todas sus pestañas. Las que no se ven se suspenden.">
            <span data-testid="browser-memory" className="shrink-0 px-1 text-sm text-muted-foreground tabular-nums">
              {memory} MB
            </span>
          </Tooltip>
        )}
        <IconButton
          label="Anotar la página"
          data-testid="browser-annotate"
          aria-pressed={annotate.step !== "off"}
          disabled={blank && annotate.step === "off"}
          onClick={() => (annotate.step === "off" ? startAnnotating("element") : stopAnnotating())}
        >
          <IconAdsClick />
        </IconButton>
        <IconButton
          label="Tamaño y tema"
          data-testid="browser-device"
          aria-pressed={deviceOpen}
          onClick={() => setDeviceOpen((open) => !open)}
        >
          <IconPhone />
        </IconButton>
        {emulated && (
          <span data-testid="browser-device-size" className="shrink-0 px-1 text-sm text-muted-foreground tabular-nums">
            {emulated.width} × {emulated.height}
          </span>
        )}
        <IconButton
          ref={moreTrigger}
          label="Más"
          data-testid="browser-more"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <IconMore />
        </IconButton>
        {moreOpen && (
          <Menu
            label="Más opciones del navegador"
            anchorRef={moreTrigger}
            align="end"
            onClose={() => setMoreOpen(false)}
            items={[
              {
                kind: "action",
                label: "Borrar cookies del navegador",
                testId: "browser-clear-cookies",
                description: "De todas las pestañas del navegador de AgentForge, no de Edge",
                onAction: () => clear("cookies"),
              },
              {
                kind: "action",
                label: "Borrar caché del navegador",
                testId: "browser-clear-cache",
                description: "De todas las pestañas del navegador de AgentForge, no de Edge",
                onAction: () => clear("cache"),
              },
            ]}
          />
        )}
      </form>
      {annotate.step !== "off" && (
        // La fila de anotar: qué se señala y, después, la nota. Empuja el hueco de la WebView, no lo tapa.
        <form
          data-testid="annotate-bar"
          aria-label="Anotar la página"
          data-step={annotate.step}
          className="flex h-9 shrink-0 items-center gap-2 overflow-x-auto border-b border-border px-1.5 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            attachAnnotation();
          }}
        >
          {annotate.step === "picking" && (
            <>
              <Segmented
                label="Qué señalar"
                options={TOOL_OPTIONS}
                value={annotate.tool}
                onChange={(tool) => {
                  if (tool !== annotate.tool) startAnnotating(tool);
                }}
                testId="annotate-tool"
              />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {annotate.tool === "element"
                  ? "Pulsa un elemento de la página. Escape cancela."
                  : "Arrastra sobre la página. Escape cancela."}
              </span>
            </>
          )}
          {annotate.step === "noting" && (
            <>
              <span data-testid="annotate-summary" className="max-w-[40%] shrink-0 truncate text-muted-foreground">
                {annotate.annotation.kind === "element"
                  ? `${annotate.annotation.tag} ${annotate.annotation.selector}`
                  : `Región de ${annotate.annotation.width} × ${annotate.annotation.height}`}
              </span>
              <TextInput
                data-testid="annotate-note"
                aria-label="Nota de la anotación"
                placeholder="¿Qué quieres decir de esto?"
                // El campo aparece al señalar y es lo siguiente que se escribe.
                autoFocus
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className="min-w-0 flex-1"
              />
              <Button type="submit" variant="primary" data-testid="annotate-attach">
                Adjuntar al mensaje
              </Button>
            </>
          )}
          {annotate.step === "error" && (
            <p role="alert" data-testid="annotate-error" className="min-w-0 flex-1 truncate text-error">
              {annotate.message}
            </p>
          )}
          <Button variant="ghost" data-testid="annotate-cancel" onClick={stopAnnotating}>
            {annotate.step === "error" ? "Cerrar" : "Cancelar"}
          </Button>
        </form>
      )}
      {deviceOpen && (
        // La fila de dispositivo: el tamaño con el que se dibuja la página y el tema que ve.
        <form
          data-testid="browser-device-bar"
          aria-label="Tamaño y tema de la página"
          className="flex h-9 shrink-0 items-center gap-2 overflow-x-auto border-b border-border px-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            applyCustom();
          }}
        >
          <Select label="Tamaño" options={DEVICE_OPTIONS} value={picked} onChange={pickDevice} testId="device-select" />
          {picked === "custom" && (
            <>
              <TextInput
                data-testid="device-width"
                aria-label="Ancho en píxeles"
                inputMode="numeric"
                placeholder="Ancho"
                value={customWidth}
                onChange={(event) => setCustomWidth(event.target.value)}
                className="w-20! tabular-nums"
              />
              <span className="text-sm text-muted-foreground">×</span>
              <TextInput
                data-testid="device-height"
                aria-label="Alto en píxeles"
                inputMode="numeric"
                placeholder="Alto"
                value={customHeight}
                onChange={(event) => setCustomHeight(event.target.value)}
                className="w-20! tabular-nums"
              />
              <Button type="submit" data-testid="device-apply">
                Aplicar
              </Button>
            </>
          )}
          <span className="ml-auto" />
          <Segmented
            label="Tema de la página"
            options={SCHEME_OPTIONS}
            value={scheme}
            onChange={changeScheme}
            testId="device-scheme"
          />
        </form>
      )}
      {error && (
        <p role="alert" data-testid="browser-error" className="px-3 py-1 text-sm text-error">
          {error}
        </p>
      )}
      {/* Aquí encima va la WebView del navegador: este hueco marca su sitio. En blanco, la WebView se
          oculta y el hueco enseña los servidores en marcha. */}
      <div ref={box} data-testid="browser-view" className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
        {blank && (
          <div data-testid="browser-empty" className="m-auto flex w-full max-w-[420px] flex-col gap-2 px-4 py-6">
            <div className="flex items-center justify-between gap-2 px-2.5">
              <h2 className="axes-ui text-base font-medium text-foreground">Servidores en marcha</h2>
              <IconButton label="Volver a buscar" data-testid="dev-servers-refresh" onClick={scan}>
                <IconRefresh />
              </IconButton>
            </div>
            {serversError ? (
              <p role="alert" data-testid="dev-servers-error" className="px-2.5 text-sm text-error">
                {serversError}
              </p>
            ) : servers === null ? (
              <p className="px-2.5 text-sm text-muted-foreground">Buscando…</p>
            ) : (
              <>
                {project.length > 0 ? (
                  <ul className="flex flex-col">
                    {project.map((server) => (
                      <li key={server.puerto}>
                        <ServerRow server={server} onOpen={go} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-2.5 text-sm text-muted-foreground">No hay ningún servidor en marcha en este proyecto.</p>
                )}
                {others.length > 0 && (
                  <>
                    <Button
                      variant="ghost"
                      data-testid="dev-servers-others"
                      aria-expanded={showOthers}
                      className="self-start"
                      onClick={() => setShowOthers((shown) => !shown)}
                    >
                      {showOthers ? "Ocultar otros puertos" : `Mostrar otros puertos (${others.length})`}
                    </Button>
                    {showOthers && (
                      <ul className="flex flex-col">
                        {others.map((server) => (
                          <li key={server.puerto}>
                            <ServerRow server={server} onOpen={go} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
