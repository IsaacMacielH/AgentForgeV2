import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dotClass } from "./attention";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { MessageHit } from "./generated/MessageHit";
import { IconChevronDown, IconCommand, IconFile, IconFilter, IconFolder } from "./icons";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { Menu, type MenuItem } from "./ui/Menu";
import { Tooltip } from "./ui/Tooltip";
import type { Project } from "./projects";
import {
  ageLabel,
  canSearchMessages,
  type ConversationHit,
  detectPrefix,
  type FileEntry,
  hasFilters,
  highlight,
  indexFiles,
  type ListFolder,
  loadSearchView,
  MODES,
  type MessageRow,
  messageRows,
  modeInfo,
  type SearchMode,
  type SearchView,
  saveSearchView,
  searchCommands,
  searchConversations,
  searchFiles,
  searchProjects,
} from "./search";
import { useShortcut } from "./shortcuts";
import { ATTENTION_LABEL } from "./sidebarView";
import type { State } from "./store";

/** Un comando de la app, con su atajo si lo tiene. Los que no aplican no se pasan. */
export type PaletteCommand = { id: string; label: string; shortcut?: string; run: () => void };

/** Como mucho estas filas en el DOM; el resto se alcanza acotando la búsqueda. */
const MAX_ROWS = 50;

type Row =
  | { kind: "conversation"; key: string; hit: ConversationHit }
  | { kind: "message"; key: string; message: MessageRow }
  | { kind: "project"; key: string; project: Project }
  | { kind: "file"; key: string; file: FileEntry }
  | { kind: "command"; key: string; command: PaletteCommand };

type Index = { conversation: string; files: FileEntry[]; truncated: boolean; done: boolean };

/** La respuesta del núcleo a la búsqueda en mensajes de `query`; `hits` es `null` si la orden falló. */
type MessageSearch = { query: string; hits: MessageHit[] | null };

/** Cuánto se espera sin teclear antes de preguntar al núcleo por los mensajes. */
const MESSAGE_DEBOUNCE_MS = 200;

/** El texto con lo que coincide marcado, sin importar mayúsculas ni acentos. */
function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((segment, index) =>
        segment.match ? (
          // biome-ignore lint: los trozos de un texto no cambian de sitio.
          <mark key={index} className="rounded-sm bg-search-match text-inherit">
            {segment.text}
          </mark>
        ) : (
          segment.text
        ),
      )}
    </>
  );
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

const EMPTY: Record<SearchMode, string> = {
  conversations: "Ninguna conversación coincide.",
  projects: "Ningún proyecto coincide.",
  files: "Ningún archivo coincide.",
  commands: "Ningún comando coincide.",
};

/** Lo que mide la caja: 640 px, o lo que quepa con 16 px de margen. */
const WIDTH = 640;

/**
 * Dónde se centra: en la ventana, como la referencia, salvo que así tape la barra lateral; entonces, en el
 * área principal (`<main>`). Devuelve los bordes de la franja donde se centra.
 */
function band(): { left: number; right: number } {
  const main = document.querySelector("main")?.getBoundingClientRect();
  const width = Math.min(WIDTH, window.innerWidth - 32);
  if (!main || main.width === 0) return { left: 0, right: 0 };
  return (window.innerWidth - width) / 2 >= main.left + 16
    ? { left: 0, right: 0 }
    : { left: main.left, right: window.innerWidth - main.right };
}

function useBand(): { left: number; right: number } {
  const [area, setArea] = useState(band);
  useLayoutEffect(() => {
    const update = () =>
      setArea((old) => {
        const next = band();
        return old.left === next.left && old.right === next.right ? old : next;
      });
    update();
    window.addEventListener("resize", update);
    const main = document.querySelector("main");
    const observer = main ? new ResizeObserver(update) : undefined;
    if (main) observer?.observe(main);
    return () => {
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, []);
  return area;
}

export function SearchPalette({
  state,
  current,
  projects,
  commands,
  onSelect,
  onNewIn,
  onOpenFile,
  initialMode,
  onClose,
}: {
  state: Pick<State, "conversations" | "espacios" | "approvals" | "tareas" | "providers">;
  /** La conversación abierta: sus carpetas son donde busca «Archivos». */
  current: ConversationInfo | undefined;
  projects: Project[];
  commands: PaletteCommand[];
  onSelect: (conversation: string) => void;
  onNewIn: (folder: string) => void;
  onOpenFile: (root: string, path: string) => void;
  /** En qué modo abre: Conversaciones (Ctrl+K), Archivos (Ctrl+P) o Comandos (Ctrl+Mayús+P). */
  initialMode?: SearchMode | null;
  onClose: () => void;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const optionId = (index: number) => `${uid}-opt-${index}`;
  const dialog = useRef<HTMLDivElement>(null);
  const area = useBand();
  const input = useRef<HTMLInputElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  /** Dónde estaba el foco al abrir: vuelve ahí al cerrar. */
  const opener = useRef<Element | null | undefined>(undefined);
  if (opener.current === undefined) opener.current = document.activeElement;

  // Abre en el modo de su atajo (Conversaciones si no); solo la ordenación y los filtros se recuerdan.
  const [mode, setMode] = useState<SearchMode>(initialMode ?? "conversations");
  // Abierto, Ctrl+P y Ctrl+Mayús+P cambian de modo y Ctrl+K vuelve a Conversaciones, con el foco en el campo.
  const switchTo = (next: SearchMode) => {
    setMode(next);
    input.current?.focus();
  };
  useShortcut("search", () => switchTo("conversations"), { modal: true });
  useShortcut("search-files", () => switchTo("files"), { modal: true });
  useShortcut("commands", () => switchTo("commands"), { modal: true });
  const [text, setText] = useState("");
  const [view, setView] = useState<SearchView>(loadSearchView);
  const [menu, setMenu] = useState<"mode" | "filter" | null>(null);
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<Index | null>(null);

  const changeView = (patch: Partial<SearchView>) => {
    setView((before) => {
      const next = { ...before, ...patch };
      saveSearchView(next);
      return next;
    });
  };

  const focusInput = () => {
    input.current?.focus();
  };

  // Foco al input al abrir y de vuelta a donde estaba al cerrar.
  useEffect(() => {
    focusInput();
    return () => {
      const back =
        opener.current instanceof HTMLElement && opener.current.isConnected && opener.current !== document.body
          ? opener.current
          : document.querySelector<HTMLElement>('[data-testid="open-search"]');
      back?.focus();
    };
  }, []);

  // El índice de archivos se hace al entrar en el modo, una vez por conversación, y se cancela al cerrar.
  const currentId = current?.conversacion.id;
  const latestCurrent = useRef(current);
  latestCurrent.current = current;
  const running = useRef<{ conversation: string; signal: { cancelled: boolean } } | null>(null);
  useEffect(() => {
    const roots = latestCurrent.current?.conversacion.raices;
    if (mode !== "files" || !currentId || !roots || running.current?.conversation === currentId) return;
    if (running.current) running.current.signal.cancelled = true;
    const signal = { cancelled: false };
    running.current = { conversation: currentId, signal };
    const list: ListFolder = async (root, path) => {
      const result = await send({ type: "list_dir", conversation: currentId, root, path });
      return result.type === "entries" ? { entries: result.entries, recortado: result.recortado } : null;
    };
    setIndex({ conversation: currentId, files: [], truncated: false, done: false });
    void indexFiles(
      roots.map((root) => ({ id: root.id, ruta: root.ruta })),
      list,
      signal,
      (progress) => setIndex({ conversation: currentId, ...progress }),
    );
  }, [mode, currentId]);
  useEffect(
    () => () => {
      if (running.current) running.current.signal.cancelled = true;
    },
    [],
  );

  // En los mensajes: tras 200 ms sin teclear, una petición al núcleo. Cada una lleva su número: solo vale la
  // respuesta de la última, y cerrar, cambiar de modo o seguir escribiendo descarta lo pendiente.
  const [messageSearch, setMessageSearch] = useState<MessageSearch | null>(null);
  const messageSeq = useRef(0);
  const searchesMessages = mode === "conversations" && canSearchMessages(text);
  useEffect(() => {
    messageSeq.current += 1;
    if (!searchesMessages) return;
    const ticket = messageSeq.current;
    const query = text;
    const timer = setTimeout(() => {
      const answer = (hits: MessageHit[] | null) => {
        if (ticket === messageSeq.current) setMessageSearch({ query, hits });
      };
      send({ type: "search_messages", query: query.trim(), limit: 30 }).then(
        (result) => answer(result.type === "message_hits" ? result.hits : null),
        () => answer(null),
      );
    }, MESSAGE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      messageSeq.current += 1;
    };
  }, [searchesMessages, text]);

  const cliName = (agent: string) => state.providers.find((provider) => provider.id === agent)?.nombre ?? agent;

  const found = useMemo(() => {
    switch (mode) {
      case "conversations": {
        const hits = searchConversations(
          state.conversations,
          state.espacios,
          state.approvals,
          state.tareas,
          cliName,
          view,
          text,
        );
        return hits.map((hit): Row => ({ kind: "conversation", key: hit.info.conversacion.id, hit }));
      }
      case "projects":
        return searchProjects(projects, text).map(
          (project): Row => ({ kind: "project", key: project.espacio.id, project }),
        );
      case "commands":
        return searchCommands(commands, text).map((command): Row => ({ kind: "command", key: command.id, command }));
      case "files": {
        const files = index && index.conversation === currentId ? index.files : [];
        return searchFiles(files, text).map(
          (file): Row => ({ kind: "file", key: `${file.root}:${file.path}`, file }),
        );
      }
    }
    // biome-ignore lint: `cliName` solo depende de `state.providers`.
  }, [mode, text, view, state.conversations, state.espacios, state.approvals, state.tareas, state.providers, projects, commands, index, currentId]);
  const titleRows = found.slice(0, MAX_ROWS);
  // La respuesta vale solo para el texto que la pidió; mientras llega la de este, «buscando…».
  const messageAnswer = searchesMessages && messageSearch?.query === text ? messageSearch : null;
  const messagesPending = searchesMessages && !messageAnswer;
  const messageList = useMemo(() => {
    if (!messageAnswer?.hits) return [];
    const titleIds = new Set(found.slice(0, MAX_ROWS).map((row) => row.key));
    return messageRows(messageAnswer.hits, state.conversations, titleIds, view).map(
      (message): Row => ({ kind: "message", key: `message:${message.conversation.conversacion.id}`, message }),
    );
  }, [messageAnswer, found, state.conversations, view]);
  // Las flechas recorren los dos grupos como una sola lista.
  const rows = [...titleRows, ...messageList];
  // El rótulo sale mientras se busca y cuando hay filas; si la orden falló o no hay nada, no sale.
  const messagesHeading = messagesPending
    ? "En los mensajes · buscando…"
    : messageList.length > 0
      ? "En los mensajes"
      : null;

  // Una consulta nueva vuelve a la primera fila.
  // biome-ignore lint: se reinicia justo al cambiar el modo, el texto o la vista.
  useEffect(() => setActive(0), [mode, text, view]);
  const activeRow = Math.min(active, Math.max(0, rows.length - 1));
  useEffect(() => {
    document.getElementById(optionId(activeRow))?.scrollIntoView({ block: "nearest" });
    // biome-ignore lint: `optionId` es estable.
  }, [activeRow, rows.length]);

  const activate = (row: Row | undefined) => {
    if (!row) return;
    switch (row.kind) {
      case "conversation":
        onSelect(row.hit.info.conversacion.id);
        break;
      case "message":
        onSelect(row.message.conversation.conversacion.id);
        break;
      case "project":
        onNewIn(row.project.carpeta);
        break;
      case "file":
        onOpenFile(row.file.root, row.file.path);
        break;
      case "command":
        row.command.run();
        break;
    }
    onClose();
  };

  const onChange = (value: string) => {
    const prefixed = detectPrefix(value);
    if (prefixed) {
      setMode(prefixed.mode);
      setText(prefixed.text);
    } else {
      setText(value);
    }
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (rows.length > 0) setActive((activeRow + 1) % rows.length);
        return;
      case "ArrowUp":
        event.preventDefault();
        if (rows.length > 0) setActive((activeRow - 1 + rows.length) % rows.length);
        return;
      case "Enter":
        event.preventDefault();
        if (!event.nativeEvent.isComposing) activate(rows[activeRow]);
        return;
      case "Backspace":
        // Con el input vacío, borrar sale del modo.
        if (text === "" && mode !== "conversations") {
          event.preventDefault();
          setMode("conversations");
        }
        return;
    }
  };

  // Escape cierra (el menú, si lo hay, ya se lo quedó); Tab no sale del diálogo.
  const onDialogKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    if ((event.target as HTMLElement).closest('[role="menu"]')) {
      event.preventDefault();
      return;
    }
    const focusable = Array.from(
      dialog.current?.querySelectorAll<HTMLElement>("input, button:not([disabled])") ?? [],
    ).filter((element) => element.tabIndex >= 0 && !element.closest('[role="menu"]'));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const closeMenu = () => {
    setMenu(null);
    // El menú devuelve el foco a su botón; aquí lo importante es seguir escribiendo.
    setTimeout(focusInput, 0);
  };

  const modeItems: MenuItem[] = MODES.map(({ mode: candidate, label }) => ({
    kind: "radio",
    label,
    testId: `search-mode-${candidate}`,
    checked: candidate === mode,
    onSelect: () => setMode(candidate),
  }));

  const filterItems: MenuItem[] = [
    {
      kind: "submenu",
      label: "Ordenar",
      testId: "search-sort",
      options: [
        { label: "Última actividad", value: "activity", checked: view.sort === "activity", onSelect: () => changeView({ sort: "activity" }) },
        { label: "Título", value: "title", checked: view.sort === "title", onSelect: () => changeView({ sort: "title" }) },
      ],
    },
    { kind: "separator" },
    { kind: "heading", label: "Filtrar" },
    {
      kind: "check",
      label: "Solo sin ver",
      testId: "search-filter-unread",
      checked: view.filterUnread,
      onToggle: () => changeView({ filterUnread: !view.filterUnread }),
    },
    {
      kind: "check",
      label: "Solo las que te necesitan",
      testId: "search-filter-blocked",
      checked: view.filterBlocked,
      onToggle: () => changeView({ filterBlocked: !view.filterBlocked }),
    },
    {
      kind: "check",
      label: "Ocultar workers",
      testId: "search-filter-workers",
      checked: view.filterHideWorkers,
      onToggle: () => changeView({ filterHideWorkers: !view.filterHideWorkers }),
    },
  ];

  const now = Date.now();
  const filesIndex = mode === "files" && index && index.conversation === currentId ? index : null;
  const noConversation = mode === "files" && !current;
  const placeholder = modeInfo(mode).placeholder;

  let empty: string | null = null;
  if (noConversation) empty = "Abre una conversación para buscar en sus carpetas";
  else if (rows.length === 0 && !messagesPending && !(filesIndex && !filesIndex.done)) {
    if (mode === "conversations" && state.conversations.length === 0) empty = "Aún no hay conversaciones.";
    else if (mode === "conversations" && hasFilters(view)) empty = "Ninguna conversación coincide con el filtro.";
    else if (mode === "projects" && projects.length === 0) empty = "Aún no hay proyectos.";
    else empty = EMPTY[mode];
  }

  let status: string | null = null;
  if (filesIndex && !filesIndex.done) status = `Indexando… (${filesIndex.files.length} archivos)`;
  else if (filesIndex?.truncated) {
    status = `Índice parcial (${filesIndex.files.length} archivos): hay carpetas muy grandes o profundas que no se recorrieron.`;
  } else if (found.length > MAX_ROWS) {
    status = `Mostrando ${MAX_ROWS} de ${found.length}. Sigue escribiendo para acotar.`;
  }

  return (
    <div
      className="fixed inset-0 z-(--z-quick-picker) bg-transparent"
      data-testid="search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* A un cuarto del alto (tokens.md, 3), con 16 px de margen; el ancho baja hasta 360 px. */}
      <div className="pointer-events-none absolute top-[25vh] flex justify-center px-4" style={area}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Buscar"
        data-testid="search-palette"
        data-mode={mode}
        onKeyDown={onDialogKeyDown}
        // Pulsar en un hueco del diálogo no debe quitar el foco al input.
        onMouseDown={(event) => {
          const target = event.target as HTMLElement;
          if (target.tagName !== "INPUT" && !target.closest("button")) event.preventDefault();
        }}
        className="search-enter quick-picker pointer-events-auto flex max-h-[min(60vh,446px)] w-160 max-w-full min-w-[360px] flex-col overflow-hidden rounded-xl border border-glass-border bg-glass shadow-quick-picker"
      >
        <div className="flex h-[37px] shrink-0 items-center gap-1 border-b border-border p-1">
          <div className="relative shrink-0">
            <Tooltip content="Cambiar el modo de búsqueda">
              <button
                ref={modeButton}
                type="button"
                data-testid="search-mode"
                data-mode={mode}
                aria-haspopup="menu"
                aria-expanded={menu === "mode"}
                onClick={() => setMenu(menu === "mode" ? null : "mode")}
                className="flex h-7 cursor-default items-center gap-1 rounded-full bg-secondary pr-2 pl-3 text-base text-foreground hover:bg-sidebar-secondary aria-expanded:bg-sidebar-secondary"
              >
                {modeInfo(mode).label}
                <IconChevronDown className="text-secondary-foreground" />
              </button>
            </Tooltip>
            {menu === "mode" && (
              <Menu
                items={modeItems}
                label="Modo de búsqueda"
                anchorRef={modeButton}
                align="start"
                width={200}
                onClose={closeMenu}
              />
            )}
          </div>
          <input
            ref={input}
            type="text"
            role="combobox"
            data-testid="search-input"
            aria-label="Buscar"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={rows.length > 0 ? optionId(activeRow) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            value={text}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onInputKeyDown}
            className="min-w-0 flex-1 bg-transparent px-2 py-1 text-base outline-none placeholder:text-placeholder"
            style={{ outline: "none" }}
          />
          {mode === "conversations" && (
            <div className="relative shrink-0">
              <IconButton
                ref={filterButton}
                data-testid="search-filter"
                data-filtered={String(hasFilters(view))}
                label="Ordenar y filtrar"
                aria-haspopup="menu"
                aria-expanded={menu === "filter"}
                onClick={() => setMenu(menu === "filter" ? null : "filter")}
                className="relative"
              >
                <IconFilter />
                {hasFilters(view) && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />}
              </IconButton>
              {menu === "filter" && (
                <Menu
                  items={filterItems}
                  label="Ordenar y filtrar"
                  anchorRef={filterButton}
                  align="end"
                  width={260}
                  onClose={closeMenu}
                />
              )}
            </div>
          )}
        </div>

        <div
          id={listId}
          role="listbox"
          aria-label={modeInfo(mode).label}
          className={`min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1 [scrollbar-width:none] ${rows.length === 0 && !messagesHeading ? "hidden" : "flex flex-1"}`}
        >
          {titleRows.map((row, position) => {
            const selected = position === activeRow;
            return (
              // biome-ignore lint: el teclado vive en el input (combobox); la fila se activa con el ratón.
              <div
                key={row.key}
                id={optionId(position)}
                role="option"
                aria-selected={selected}
                data-testid="search-result"
                data-kind={row.kind}
                onMouseMove={() => {
                  if (!selected) setActive(position);
                }}
                onClick={() => activate(row)}
                className="flex h-8 shrink-0 cursor-default items-center gap-2 rounded-lg px-2.5 py-1 text-base text-foreground aria-selected:bg-secondary"
              >
                {row.kind === "conversation" && <ConversationRow hit={row.hit} query={text} now={now} />}
                {row.kind === "project" && <ProjectRow project={row.project} query={text} now={now} />}
                {row.kind === "file" && <FileRow file={row.file} query={text} severalRoots={(current?.conversacion.raices.length ?? 0) > 1} />}
                {row.kind === "command" && <CommandRow command={row.command} query={text} />}
              </div>
            );
          })}
          {messagesHeading && (
            <div role="group" aria-labelledby={`${uid}-messages`} className="flex flex-col gap-0.5" data-testid="search-messages">
              <div
                id={`${uid}-messages`}
                role="presentation"
                className="shrink-0 px-2.5 pt-1.5 pb-1 text-sm text-muted-foreground"
                data-testid="search-messages-heading"
              >
                {messagesHeading}
              </div>
              {messageList.map((row, offset) => {
                const position = titleRows.length + offset;
                const selected = position === activeRow;
                return (
                  // biome-ignore lint: el teclado vive en el input (combobox); la fila se activa con el ratón.
                  <div
                    key={row.key}
                    id={optionId(position)}
                    role="option"
                    aria-selected={selected}
                    data-testid="search-message-result"
                    data-kind={row.kind}
                    onMouseMove={() => {
                      if (!selected) setActive(position);
                    }}
                    onClick={() => activate(row)}
                    className="flex shrink-0 cursor-default flex-col rounded-lg px-2.5 py-1 text-base text-foreground aria-selected:bg-secondary"
                  >
                    {row.kind === "message" && <MessageResultRow message={row.message} query={text} />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {empty && (
          <p className="px-4 py-6 text-center text-base text-muted-foreground" data-testid="search-empty">
            {empty}
          </p>
        )}
        {status && (
          <p className="shrink-0 border-t border-border px-4 py-1.5 text-sm text-muted-foreground" data-testid="search-status">
            {status}
          </p>
        )}
        <span role="status" className="sr-only">
          {rows.length === 0 ? "" : `${found.length + messageList.length} resultados`}
        </span>
      </div>
      </div>
    </div>
  );
}

function ConversationRow({ hit, query, now }: { hit: ConversationHit; query: string; now: number }) {
  const dot = dotClass(hit.attention);
  return (
    <>
      <span className="flex size-2 shrink-0 items-center justify-center">
        {dot && <span className={`size-2 rounded-full ${dot}`} />}
      </span>
      {dot && <span className="sr-only">{ATTENTION_LABEL[hit.attention]}: </span>}
      <span className="min-w-0 shrink truncate">
        <Marked text={hit.info.conversacion.titulo} query={query} />
      </span>
      {hit.project && (
        <span className="flex min-w-0 shrink-[2] items-center gap-1 text-sm text-muted-foreground">
          <IconFolder />
          <span className="truncate">
            <Marked text={hit.project} query={query} />
          </span>
        </span>
      )}
      {hit.worker && <span className="shrink-0 text-sm text-muted-foreground">Worker · {hit.worker}</span>}
      <span className="ml-auto shrink-0 pl-2 text-sm whitespace-nowrap text-muted-foreground">
        {ageLabel(now, hit.info.updated_at_ms)}
      </span>
    </>
  );
}

function MessageResultRow({ message, query }: { message: MessageRow; query: string }) {
  return (
    <>
      <span className="min-w-0 truncate">{message.conversation.conversacion.titulo}</span>
      <span className="min-w-0 truncate text-sm text-muted-foreground" data-testid="search-message-fragment">
        {message.fromUser && "Tú: "}
        <Marked text={message.fragment} query={query} />
      </span>
    </>
  );
}

function ProjectRow({ project, query, now }: { project: Project; query: string; now: number }) {
  return (
    <>
      <span className="shrink-0 text-secondary-foreground">
        <IconFolder />
      </span>
      <span className="min-w-0 shrink-0 truncate">
        <Marked text={project.espacio.nombre} query={query} />
      </span>
      <span className="min-w-0 truncate font-mono text-sm text-muted-foreground">
        <Marked text={project.carpeta} query={query} />
      </span>
      {project.lastMs > 0 && (
        <span className="ml-auto shrink-0 pl-2 text-sm whitespace-nowrap text-muted-foreground">
          {ageLabel(now, project.lastMs)}
        </span>
      )}
    </>
  );
}

function FileRow({ file, query, severalRoots }: { file: FileEntry; query: string; severalRoots: boolean }) {
  const place = severalRoots ? [baseName(file.rootPath), file.dir].filter(Boolean).join("/") : file.dir;
  return (
    <>
      <span className="shrink-0 text-secondary-foreground">
        <IconFile />
      </span>
      <span className="min-w-0 shrink-0 truncate">
        <Marked text={file.name} query={query} />
      </span>
      {place && (
        <span className="min-w-0 truncate font-mono text-sm text-muted-foreground" title={`${file.rootPath}\\${file.path}`}>
          {place}
        </span>
      )}
    </>
  );
}

function CommandRow({ command, query }: { command: PaletteCommand; query: string }) {
  return (
    <>
      <span className="shrink-0 text-secondary-foreground">
        <IconCommand />
      </span>
      <span className="min-w-0 truncate">
        <Marked text={command.label} query={query} />
      </span>
      {command.shortcut && (
        <Kbd keys={command.shortcut} className="ml-auto shrink-0 pl-2" />
      )}
    </>
  );
}
