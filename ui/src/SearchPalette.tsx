import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dotClass } from "./attention";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import { Menu, type MenuItem } from "./Menu";
import type { Project } from "./projects";
import {
  ageLabel,
  type ConversationHit,
  detectPrefix,
  type FileEntry,
  hasFilters,
  highlight,
  indexFiles,
  type ListFolder,
  loadSearchView,
  MODES,
  modeInfo,
  type SearchMode,
  type SearchView,
  saveSearchView,
  searchCommands,
  searchConversations,
  searchFiles,
  searchProjects,
} from "./search";
import { ATTENTION_LABEL } from "./sidebarView";
import type { State } from "./store";

/** Un comando de la app, con su atajo si lo tiene. Los que no aplican no se pasan. */
export type PaletteCommand = { id: string; label: string; shortcut?: string; run: () => void };

/** Como mucho estas filas en el DOM; el resto se alcanza acotando la búsqueda. */
const MAX_ROWS = 50;

type Row =
  | { kind: "conversation"; key: string; hit: ConversationHit }
  | { kind: "project"; key: string; project: Project }
  | { kind: "file"; key: string; file: FileEntry }
  | { kind: "command"; key: string; command: PaletteCommand };

type Index = { conversation: string; files: FileEntry[]; truncated: boolean; done: boolean };

const SVG = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function IconChevron() {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" {...SVG}>
      <polyline points="2,4 6,8 10,4" />
    </svg>
  );
}

function IconFilter() {
  return (
    <svg width={16} height={16} viewBox="0 0 14 14" {...SVG}>
      <line x1={1} y1={3} x2={13} y2={3} />
      <line x1={3} y1={7} x2={11} y2={7} />
      <line x1={5} y1={11} x2={9} y2={11} />
    </svg>
  );
}

function IconFolder() {
  return (
    <svg width={13} height={13} viewBox="0 0 14 14" {...SVG}>
      <path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h2.586a1 1 0 0 1 .707.293L6.5 3.5H11.5A1.5 1.5 0 0 1 13 5v5.5A1.5 1.5 0 0 1 11.5 12h-9A1.5 1.5 0 0 1 1 10.5z" />
    </svg>
  );
}

function IconFile() {
  return (
    <svg width={13} height={13} viewBox="0 0 14 14" {...SVG}>
      <path d="M3 1.5h5l3 3v8H3z" />
      <polyline points="8,1.5 8,4.5 11,4.5" />
    </svg>
  );
}

function IconCommand() {
  return (
    <svg width={13} height={13} viewBox="0 0 14 14" {...SVG}>
      <polyline points="3,4 7,7 3,10" />
      <line x1={8} y1={10.5} x2={11.5} y2={10.5} />
    </svg>
  );
}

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

/** Horizontal del área principal (`<main>`): sobre ella se centra el buscador, sin tapar la barra lateral. */
function mainArea(): { left: number; width: number } {
  const rect = document.querySelector("main")?.getBoundingClientRect();
  if (!rect || rect.width === 0) return { left: 0, width: window.innerWidth };
  return { left: rect.left, width: rect.width };
}

function useMainArea(): { left: number; width: number } {
  const [area, setArea] = useState(mainArea);
  useLayoutEffect(() => {
    const update = () =>
      setArea((old) => {
        const next = mainArea();
        return old.left === next.left && old.width === next.width ? old : next;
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
  onClose: () => void;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const optionId = (index: number) => `${uid}-opt-${index}`;
  const dialog = useRef<HTMLDivElement>(null);
  const area = useMainArea();
  const input = useRef<HTMLInputElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  /** Dónde estaba el foco al abrir: vuelve ahí al cerrar. */
  const opener = useRef<Element | null | undefined>(undefined);
  if (opener.current === undefined) opener.current = document.activeElement;

  // Siempre abre en Conversaciones; solo la ordenación y los filtros se recuerdan.
  const [mode, setMode] = useState<SearchMode>("conversations");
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
  const rows = found.slice(0, MAX_ROWS);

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
  else if (rows.length === 0 && !(filesIndex && !filesIndex.done)) {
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
      className="fixed inset-0 z-50 bg-transparent"
      data-testid="search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* Centrado sobre el área principal, con 16 px de margen; el ancho baja hasta 360 px. */}
      <div
        className="pointer-events-none absolute top-[22vh] flex justify-center px-4"
        style={{ left: area.left, width: area.width }}
      >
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
        className="search-enter pointer-events-auto flex max-h-[60vh] w-[800px] max-w-full min-w-[360px] flex-col rounded-xl border border-glass-border bg-glass shadow-quick-picker"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border p-2">
          <div className="relative shrink-0">
            <button
              ref={modeButton}
              type="button"
              data-testid="search-mode"
              data-mode={mode}
              title="Cambiar el modo de búsqueda"
              aria-haspopup="menu"
              aria-expanded={menu === "mode"}
              onClick={() => setMenu(menu === "mode" ? null : "mode")}
              className="flex items-center gap-1.5 rounded-full border border-card-border bg-muted py-1 pr-2.5 pl-3 text-sm hover:bg-secondary"
            >
              {modeInfo(mode).label}
              <IconChevron />
            </button>
            {menu === "mode" && (
              <Menu
                items={modeItems}
                label="Modo de búsqueda"
                anchorRef={modeButton}
                placement="left-0 w-[200px]"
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
            className="min-w-0 flex-1 bg-transparent px-1 py-1 text-base outline-none placeholder:text-placeholder"
            style={{ outline: "none" }}
          />
          {mode === "conversations" && (
            <div className="relative shrink-0">
              <button
                ref={filterButton}
                type="button"
                data-testid="search-filter"
                data-filtered={hasFilters(view)}
                aria-label="Ordenar y filtrar"
                title="Ordenar y filtrar"
                aria-haspopup="menu"
                aria-expanded={menu === "filter"}
                onClick={() => setMenu(menu === "filter" ? null : "filter")}
                className="relative flex size-8 items-center justify-center rounded-lg text-secondary-foreground hover:bg-secondary hover:text-foreground"
              >
                <IconFilter />
                {hasFilters(view) && <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-foreground" />}
              </button>
              {menu === "filter" && (
                <Menu
                  items={filterItems}
                  label="Ordenar y filtrar"
                  anchorRef={filterButton}
                  placement="right-0 w-[260px]"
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
          className={`min-h-0 overflow-y-auto p-1 ${rows.length === 0 ? "hidden" : "flex-1"}`}
        >
          {rows.map((row, position) => {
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
                className="flex cursor-default items-center gap-2 rounded-lg px-3 py-1.5 text-base aria-selected:bg-secondary"
              >
                {row.kind === "conversation" && <ConversationRow hit={row.hit} query={text} now={now} />}
                {row.kind === "project" && <ProjectRow project={row.project} query={text} now={now} />}
                {row.kind === "file" && <FileRow file={row.file} query={text} severalRoots={(current?.conversacion.raices.length ?? 0) > 1} />}
                {row.kind === "command" && <CommandRow command={row.command} query={text} />}
              </div>
            );
          })}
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
          {rows.length === 0 ? "" : `${found.length} resultados`}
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
      <span className="flex size-2 shrink-0 items-center justify-center" title={ATTENTION_LABEL[hit.attention]}>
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

function ProjectRow({ project, query, now }: { project: Project; query: string; now: number }) {
  return (
    <>
      <span className="shrink-0 text-secondary-foreground">
        <IconFolder />
      </span>
      <span className="min-w-0 shrink-0 truncate">
        <Marked text={project.espacio.nombre} query={query} />
      </span>
      <span className="min-w-0 truncate font-mono text-sm text-muted-foreground" title={project.carpeta}>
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
        <kbd className="ml-auto shrink-0 rounded-sm border border-card-border px-1.5 font-sans text-xs text-muted-foreground">
          {command.shortcut}
        </kbd>
      )}
    </>
  );
}
