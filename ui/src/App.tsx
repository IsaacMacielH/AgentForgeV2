import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Canvas } from "./Canvas";
import { ChatSplit } from "./ChatSplit";
import { ConversationPane } from "./ConversationPane";
import { inboxItems, nextConversation } from "./attention";
import { ACTION_LABEL, type ErrorAction, type Problem, commandProblem, lastUserText } from "./errors";
import type { ConversationInfo } from "./generated/ConversationInfo";
import {
  type ConnectError,
  browserClose,
  closeWindow,
  connect,
  focusWindow,
  initialLink,
  pickFolder,
  replaceCore,
  send,
} from "./core";
import {
  allPanels,
  closePanel,
  defaultLayout,
  type Layout,
  newId,
  openBeside,
  type Panel,
  type PanelKind,
  parseLayout,
  setActive,
  updatePanel,
} from "./layout";
import { NewConversation } from "./NewConversation";
import { projectsOf } from "./projects";
import type { BridgeEvent } from "./generated/BridgeEvent";
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { Command } from "./generated/Command";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { TerminalInfo } from "./generated/TerminalInfo";
import { SearchPalette, type PaletteCommand } from "./SearchPalette";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";
import {
  closeLeaf,
  leafShowing,
  leavesOf,
  loadSplit,
  openSplit,
  pruneConversations,
  saveSplit,
  showIn,
  type SplitDirection,
  type SplitNode,
} from "./split";
import { TitlePanel } from "./TitlePanel";
import {
  hasActiveWork,
  initialState,
  isBusy,
  providerOf,
  reducer,
  type SeqEvent,
  selectedConversation,
} from "./store";
import { BrowserPanel } from "./BrowserPanel";
import { disposeTerminal, TerminalPanel, writeTerminal } from "./TerminalPanel";
import { DiffPanel, FilesPanel, type FileRequest } from "./ViewerPanels";

/** Dónde se recuerda si la barra lateral está desplegada. */
const SIDEBAR_KEY = "af.sidebar.abierta";

const PAGE = 100;
/** Las deltas se agrupan: un render por tanda, no uno por trozo. */
const BATCH_MS = 16;

/** Con la barra a la vista, la cabecera va sobre el chat y, si este se estrecha, los botones bajan de línea. */
const HEADER_OPEN =
  "flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-5 py-1.5";
const BUTTONS_OPEN = "flex flex-wrap items-center justify-end gap-1 text-sm whitespace-nowrap";
/** Plegada, comparte fila con el panel del título (44 px fijos): no baja de línea, los botones se desplazan. */
const HEADER_FOLDED = "flex h-full min-w-0 flex-1 items-center gap-x-3 px-5";
const BUTTONS_FOLDED =
  "flex min-w-0 items-center justify-end gap-1 overflow-x-auto text-sm whitespace-nowrap [scrollbar-width:none]";

const headerButton =
  "rounded-lg px-2 py-1 text-secondary-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50";

/** El tamaño de una terminal nueva, a media ventana: la TUI no debe pintarse dos veces al abrir. */
function guessTerminalSize(): { cols: number; rows: number } {
  const main = document.querySelector("main");
  const width = (main?.clientWidth ?? 900) / 2;
  const height = (main?.clientHeight ?? 700) - 40;
  return {
    cols: Math.max(40, Math.floor((width - 24) / 7.6)),
    rows: Math.max(10, Math.floor(height / 17)),
  };
}

function allOf(layout: Layout): Panel[] {
  return allPanels(layout);
}

function setActiveOf(layout: Layout, panel: string): Layout {
  return setActive(layout, panel);
}

function panelTitle(panel: Panel, terminals: TerminalInfo[], chat: string): string {
  switch (panel.kind) {
    case "chat":
      return chat;
    case "diff":
      return "Cambios";
    case "files":
      return "Archivos";
    case "browser":
      return "Navegador";
    case "terminal":
      return terminals.find((terminal) => terminal.id === panel.terminal)?.titulo ?? "Terminal";
  }
}

const button =
  "rounded-lg border border-card-border bg-muted px-3 py-1.5 text-base font-medium hover:bg-secondary disabled:opacity-50";

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [closing, setClosing] = useState(false);
  const [remember, setRemember] = useState(false);
  const [commandError, setCommandError] = useState<Problem | null>(null);
  const [settings, setSettings] = useState(false);
  /** Ajustes, ya en sus roles. */
  const openRoles = useCallback(() => {
    setSettings(true);
    requestAnimationFrame(() => document.getElementById("settings-roles")?.scrollIntoView({ block: "start" }));
  }, []);
  /** La pantalla de elegir proyecto para una conversación nueva. */
  const [choosing, setChoosing] = useState(false);
  const [confirmFull, setConfirmFull] = useState(false);
  const [confirmTui, setConfirmTui] = useState(false);
  /** Lo último de cada espacio, sin esperar a que vuelva del núcleo. */
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
  /** El chat dividido: varias conversaciones a la vez. Es de la ventana, no de un espacio. */
  const [split, setSplitState] = useState<SplitNode | null>(loadSplit);
  const splitRef = useRef(split);
  const updateSplit = useCallback((next: SplitNode | null) => {
    splitRef.current = next;
    setSplitState(next);
    saveSplit(next);
  }, []);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Se abre la terminal en cuanto el turno que se detuvo termine. */
  const openTuiWhenIdle = useRef<string | null>(null);

  /** Dónde va la cabecera de la conversación con la barra plegada: en la fila del título. */
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  /** Barra lateral desplegada (se recuerda). El panel del título no depende de ella. */
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, String(sidebarOpen));
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  }, [sidebarOpen]);

  /** El buscador (Ctrl+K o el botón de la lupa). */
  const [searchOpen, setSearchOpen] = useState(false);
  const searchOpenNow = useRef(false);
  searchOpenNow.current = searchOpen;
  /** El archivo que el buscador pidió abrir en el panel de archivos, hasta que el panel lo atiende. */
  const [fileRequest, setFileRequest] = useState<FileRequest | null>(null);

  // La petición de cierre llega por un canal que se crea una vez: lee siempre el estado actual.
  const latest = useRef(state);
  latest.current = state;

  const run = useCallback(async (command: Command) => {
    const result = await send(command);
    setCommandError(commandProblem(result));
    return result;
  }, []);

  const refresh = useCallback(async () => {
    const result = await send({ type: "get_snapshot" });
    if (result.type === "snapshot") dispatch({ type: "snapshot", snapshot: result.snapshot });
  }, []);

  const loadThread = useCallback(async (conversation: string) => {
    const result = await send({ type: "get_messages", conversation, before: null, limit: PAGE });
    if (result.type === "messages") {
      dispatch({
        type: "messages",
        conversation,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  }, []);

  const closeAccordingTo = useCallback(async (behavior: CloseBehavior) => {
    if (behavior === "stop_all") await send({ type: "shutdown" });
    await closeWindow();
  }, []);

  const onCloseRequested = useCallback(() => {
    const current = latest.current;
    if (current.connection.status !== "connected") {
      void closeWindow();
    } else if (!hasActiveWork(current)) {
      void closeAccordingTo("stop_all");
    } else if (current.closeBehavior) {
      void closeAccordingTo(current.closeBehavior);
    } else {
      setClosing(true);
    }
  }, [closeAccordingTo]);

  const pending = useRef<SeqEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushEvents = useCallback(() => {
    timer.current = null;
    const events = pending.current;
    pending.current = [];
    if (events.length > 0) dispatch({ type: "events", events });
  }, []);

  const onEvent = useCallback(
    (event: BridgeEvent) => {
      switch (event.type) {
        case "server":
          if (event.message.kind === "event" && event.message.event.type === "terminal_output") {
            writeTerminal(event.message.event.terminal, event.message.event.data);
          } else if (event.message.kind === "event") {
            pending.current.push({ seq: event.message.seq, event: event.message.event });
            timer.current ??= setTimeout(flushEvents, BATCH_MS);
          }
          break;
        case "core_lost":
          flushEvents();
          dispatch({ type: "lost", reason: event.reason });
          break;
        case "close_requested":
          onCloseRequested();
          break;
      }
    },
    [flushEvents, onCloseRequested],
  );

  const start = useCallback(async () => {
    dispatch({ type: "connecting" });
    try {
      const connected = await connect(onEvent);
      dispatch({
        type: "connected",
        corePid: connected.core_pid,
        versions: { app: connected.app_version, core: connected.core_version },
      });
      await refresh();
      const link = await initialLink();
      if (link) dispatch({ type: "select", conversation: link });
      const selected = link ?? latest.current.selected;
      if (selected) await loadThread(selected);
      performance.mark("core-connected");
    } catch (error) {
      const failure = error as Partial<ConnectError> | string;
      if (typeof failure === "object" && failure && typeof failure.message === "string") {
        dispatch({ type: "lost", reason: failure.message, mismatch: failure.mismatch === true });
      } else {
        dispatch({ type: "lost", reason: String(error) });
      }
    }
  }, [loadThread, onEvent, refresh]);

  // Un núcleo de otra versión no acepta esta ventana: se apaga y se arranca el de la instalación.
  const replaceAndStart = async () => {
    dispatch({ type: "connecting" });
    try {
      await replaceCore();
    } catch (error) {
      dispatch({ type: "lost", reason: String(error), mismatch: true });
      return;
    }
    await start();
  };

  const started = useRef(false);
  useEffect(() => {
    // StrictMode ejecuta los efectos dos veces en desarrollo: solo debe haber una conexión.
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(() => {
    if (!state.needsSnapshot) return;
    void refresh();
    if (state.selected) void loadThread(state.selected);
  }, [state.needsSnapshot, state.selected, refresh, loadThread]);

  const current = selectedConversation(state);
  const selectedId = current?.conversacion.id;

  // Elegir una conversación con la división abierta la pone en el panel enfocado, salvo que ya se vea en otro.
  const select = useCallback(
    (conversation: string) => {
      setCommandError(null);
      setSettings(false);
      setChoosing(false);
      const root = splitRef.current;
      if (root && !leafShowing(root, conversation)) {
        const at = leafShowing(root, latest.current.selected ?? "") ?? leavesOf(root)[0];
        updateSplit(showIn(root, at.id, conversation).root);
      }
      dispatch({ type: "select", conversation });
      void send({ type: "mark_seen", conversation });
    },
    [updateSplit],
  );

  // Una conversación eliminada deja su panel; con menos de dos paneles ya no hay división.
  useEffect(() => {
    if (!split || state.conversations.length === 0) return;
    const known = new Set(state.conversations.map((info) => info.conversacion.id));
    if (leavesOf(split).every((leaf) => known.has(leaf.conversation))) return;
    updateSplit(pruneConversations(split, (conversation) => known.has(conversation)));
  }, [split, state.conversations, updateSplit]);

  // Qué mira esta ventana: de eso depende qué queda sin ver y si se avisa.
  const [windowFocused, setWindowFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const focus = () => setWindowFocused(true);
    const blur = () => setWindowFocused(false);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, []);
  const isConnected = state.connection.status === "connected";
  useEffect(() => {
    if (!isConnected) return;
    void send({
      type: "set_focus",
      client: 0,
      conversation: selectedId ?? null,
      focused: windowFocused,
    });
    // Volver a la ventana sobre una conversación que terminó también es haberla visto.
    if (windowFocused && selectedId) void send({ type: "mark_seen", conversation: selectedId });
  }, [isConnected, selectedId, windowFocused]);

  // Un enlace, con la ventana ya abierta.
  const revealed = state.reveal;
  useEffect(() => {
    if (!revealed) return;
    select(revealed);
    void focusWindow();
  }, [revealed, select]);

  const inbox = useMemo(
    () => inboxItems(state.conversations, state.approvals),
    [state.conversations, state.approvals],
  );

  // Ctrl+J: lo siguiente que te necesita.
  const jump = useRef(() => {});
  jump.current = () => {
    const next = nextConversation(inbox, selectedId ?? null);
    if (next) select(next);
  };
  // Atajos: Ctrl+J salta a lo siguiente que te necesita, Ctrl+B pliega la barra lateral, Ctrl+K busca.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
      // Con el buscador abierto, Ctrl+K solo vuelve a él; los demás atajos esperan.
      if (searchOpenNow.current && key !== "k") return;
      if (key === "j") jump.current();
      else if (key === "b") setSidebarOpen((open) => !open);
      else if (key === "k") setSearchOpen(true);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  // Al abrir la ventana, se vuelve a la conversación más reciente.
  const newest = state.conversations.find((info) => !info.conversacion.archivada)?.conversacion.id;
  // Con la división abierta, se vuelve a una de las que se ven; si no, a la más reciente.
  const inSplit = split
    ? leavesOf(split).find((leaf) =>
        state.conversations.some((info) => info.conversacion.id === leaf.conversation),
      )?.conversation
    : undefined;
  useEffect(() => {
    const target = inSplit ?? newest;
    if (!state.selected && target) select(target);
  }, [state.selected, inSplit, newest, select]);

  const createIn = async (folder: string) => {
    const result = await run({ type: "create_conversation", folder });
    if (result.type === "conversation") select(result.info.conversacion.id);
  };

  const openFolder = async () => {
    const folder = await pickFolder();
    if (folder) await createIn(folder);
  };

  /** El «+» de un proyecto: siempre una conversación nueva en su carpeta. */
  const startIn = async (folder: string | null) => {
    if (folder) await createIn(folder);
    else await openFolder();
  };

  const projects = useMemo(() => projectsOf(state), [state.espacios, state.conversations]);

  /** «Nueva conversación»: con proyectos conocidos se elige uno; sin ninguno, solo queda elegir carpeta. */
  const newConversation = () => {
    if (projects.length === 0) {
      void openFolder();
      return;
    }
    setSettings(false);
    setChoosing(true);
  };

  const loadOlder = useCallback(async (conversation: string) => {
    const before = latest.current.threads[conversation]?.messages[0]?.id ?? null;
    const result = await send({ type: "get_messages", conversation, before, limit: PAGE });
    if (result.type === "messages") {
      dispatch({
        type: "older",
        conversation,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  }, []);

  const chooseClose = async (behavior: CloseBehavior) => {
    setClosing(false);
    if (remember) await send({ type: "set_close_behavior", behavior });
    await closeAccordingTo(behavior);
  };

  const changeMode = (mode: ModoPermisos) => {
    if (!selectedId) return;
    if (mode === "acceso_total") {
      setConfirmFull(true);
      return;
    }
    void run({ type: "set_mode", conversation: selectedId, mode, confirmed: false });
  };

  const espacioId = current?.conversacion.espacio;
  const espacio = state.espacios.find((candidate) => candidate.id === espacioId);
  const layout: Layout = espacioId
    ? (layouts[espacioId] ?? parseLayout(espacio?.diseno_paneles))
    : defaultLayout();
  // Abrir una terminal espera al núcleo: al volver, el diseño puede haber cambiado (otro panel abierto).
  const latestLayout = useRef(layout);
  latestLayout.current = layout;

  const changeLayout = (next: Layout) => {
    if (!espacioId) return;
    setLayouts((known) => ({ ...known, [espacioId]: next }));
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void send({ type: "set_layout", espacio: espacioId, diseno: JSON.stringify(next) });
    }, 300);
  };

  const openPanel = (kind: PanelKind, terminal?: string) => {
    const now = latestLayout.current;
    const existing = !terminal
      ? allOf(now).find((panel) => panel.kind === kind)
      : allOf(now).find((panel) => panel.terminal === terminal);
    if (existing) {
      changeLayout(setActiveOf(now, existing.id));
      return;
    }
    changeLayout(openBeside(now, { id: newId("panel"), kind, terminal }));
  };

  /** El buscador abre un archivo: el panel de archivos, ya en él. */
  const openFile = (root: string, path: string) => {
    if (!selectedId) return;
    setSettings(false);
    setChoosing(false);
    setFileRequest({ conversation: selectedId, root, path });
    openPanel("files");
  };

  const openTerminal = async () => {
    if (!espacioId || !current) return;
    const result = await run({
      type: "open_terminal",
      espacio: espacioId,
      cwd: current.conversacion.raices[0].ruta,
      ...guessTerminalSize(),
    });
    if (result.type === "terminal") openPanel("terminal", result.info.id);
  };

  const openTui = async (conversation: string) => {
    const result = await run({ type: "open_tui", conversation, ...guessTerminalSize() });
    if (result.type === "terminal") openPanel("terminal", result.info.id);
  };

  const requestTui = () => {
    if (!current) return;
    if (isBusy(current.turn)) setConfirmTui(true);
    else void openTui(current.conversacion.id);
  };

  // «Detener y abrir»: la terminal se abre cuando el turno ya no está en curso.
  const busyNow = current ? isBusy(current.turn) : false;
  // biome-ignore lint: solo debe mirar cuando cambia si está ocupada.
  useEffect(() => {
    const waiting = openTuiWhenIdle.current;
    if (waiting && waiting === selectedId && !busyNow) {
      openTuiWhenIdle.current = null;
      void openTui(waiting);
    }
  }, [busyNow, selectedId]);

  const closeTerminalOf = (panel: Panel) => {
    changeLayout(closePanel(layout, panel.id));
    // Un navegador solo existe mientras su panel está abierto.
    if (panel.kind === "browser") void browserClose(panel.id).catch(() => {});
    if (panel.terminal) {
      disposeTerminal(panel.terminal);
      void run({ type: "close_terminal", terminal: panel.terminal });
    }
  };

  const addRoot = async () => {
    if (!selectedId) return;
    const folder = await pickFolder(true);
    if (folder) void run({ type: "add_root", conversation: selectedId, folder });
  };

  const connected = state.connection.status === "connected";
  const provider = providerOf(state, current);
  const agentName = provider?.nombre ?? "La CLI";
  // El botón del aviso de un comando que falló: lo mismo que el de un turno fallido, sobre la conversación enfocada.
  const retryText = lastUserText(current ? state.threads[current.conversacion.id]?.messages : undefined);
  const onAction = (action: ErrorAction) => {
    if (action === "settings") setSettings(true);
    else if (action === "terminal") void openTerminal();
    else if (current && retryText) {
      void run({
        type: "send_message",
        conversation: current.conversacion.id,
        text: retryText,
        attachments: [],
      });
    }
  };
  /** Cierra la terminal donde seguía la CLI de una conversación. */
  const closeTui = (terminal: string) => {
    const panel = allOf(layout).find((candidate) => candidate.terminal === terminal);
    if (panel) closeTerminalOf(panel);
    else void run({ type: "close_terminal", terminal });
  };

  /** «Dividir» desde la barra lateral: la conversación elegida se ve junto a la que estás mirando. */
  const divide = (conversation: string, direction: SplitDirection) => {
    const selected = latest.current.selected;
    if (!selected || conversation === selected) return;
    const focused = leafShowing(splitRef.current, selected)?.id ?? null;
    const { root } = openSplit(splitRef.current, selected, conversation, direction, focused, () =>
      newId("div"),
    );
    updateSplit(root);
    select(conversation);
  };

  /** Quita un panel de la división; si era el enfocado, pasas al primero que queda. */
  const closePane = (leaf: { id: string; conversation: string }) => {
    const root = splitRef.current;
    if (!root) return;
    const rest = closeLeaf(root, leaf.id);
    const remaining = leavesOf(root).filter((candidate) => candidate.id !== leaf.id);
    updateSplit(rest);
    if (leaf.conversation === latest.current.selected && remaining[0]) select(remaining[0].conversation);
  };

  /** Archivar o restaurar. Si era la que estabas viendo, pasas a la siguiente que queda a la vista. */
  const archive = async (conversation: string, archived: boolean) => {
    const result = await run({ type: "set_archived", conversation, archived });
    if (result.type === "error" || !archived || conversation !== latest.current.selected) return;
    const next = latest.current.conversations.find(
      (info) => !info.conversacion.archivada && info.conversacion.id !== conversation,
    );
    if (next) select(next.conversacion.id);
    else dispatch({ type: "select", conversation: null });
  };

  // «marcar todo como visto»: recorre las conversaciones con sin_ver.
  const markAllSeen = () => {
    for (const info of state.conversations) {
      if (info.conversacion.sin_ver) {
        void run({ type: "mark_seen", conversation: info.conversacion.id });
      }
    }
  };

  /** Lo que ofrece el buscador en el modo Comandos; lo que no aplica ahora, no sale. */
  const paletteCommands: PaletteCommand[] = [];
  const showCanvas = () => {
    setSettings(false);
    setChoosing(false);
  };
  if (connected) {
    paletteCommands.push(
      { id: "new-conversation", label: "Nueva conversación", run: newConversation },
      { id: "new-project", label: "Crear nuevo proyecto", run: () => void openFolder() },
    );
  }
  paletteCommands.push(
    {
      id: "toggle-sidebar",
      label: "Mostrar u ocultar la barra lateral",
      shortcut: "Ctrl + B",
      run: () => setSidebarOpen((open) => !open),
    },
    { id: "settings", label: "Ajustes", run: () => setSettings(true) },
  );
  if (inbox.length > 0) {
    paletteCommands.push({
      id: "next",
      label: "Ir a lo siguiente que te necesita",
      shortcut: "Ctrl + J",
      run: () => jump.current(),
    });
  }
  if (current) {
    if (connected) {
      paletteCommands.push(
        {
          id: "terminal",
          label: "Abrir terminal",
          run: () => {
            showCanvas();
            void openTerminal();
          },
        },
        { id: "tui", label: "Abrir en la terminal de la CLI", run: requestTui },
      );
    }
    paletteCommands.push(
      {
        id: "diff",
        label: "Ver cambios",
        run: () => {
          showCanvas();
          openPanel("diff");
        },
      },
      {
        id: "files",
        label: "Ver archivos",
        run: () => {
          showCanvas();
          openPanel("files");
        },
      },
      {
        id: "browser",
        label: "Abrir navegador",
        run: () => {
          showCanvas();
          changeLayout(openBeside(layout, { id: newId("web"), kind: "browser" }));
        },
      },
    );
  }
  if (state.conversations.some((info) => info.conversacion.sin_ver)) {
    paletteCommands.push({ id: "mark-seen", label: "Marcar todo como visto", run: markAllSeen });
  }

  const headerFolded = !sidebarOpen && !settings && current !== undefined && !choosing;
  const header = current ? (
    <header className={sidebarOpen ? HEADER_OPEN : HEADER_FOLDED}>
      <h2 className="axes-ui min-w-0 flex-1 basis-32 truncate text-base font-medium" data-testid="title">
        {current.conversacion.titulo}
      </h2>
      <span className={sidebarOpen ? BUTTONS_OPEN : BUTTONS_FOLDED}>
        <button
          type="button"
          className={headerButton}
          data-testid="open-tui"
          disabled={!connected}
          title="Abre la interfaz propia de esta CLI, en esta conversación"
          onClick={requestTui}
        >
          Abrir en terminal
        </button>
        <button
          type="button"
          className={headerButton}
          data-testid="open-terminal"
          disabled={!connected}
          onClick={() => void openTerminal()}
        >
          Terminal
        </button>
        <button
          type="button"
          className={headerButton}
          data-testid="open-diff"
          onClick={() => openPanel("diff")}
        >
          Cambios
        </button>
        <button
          type="button"
          className={headerButton}
          data-testid="open-files"
          onClick={() => openPanel("files")}
        >
          Archivos
        </button>
        <button
          type="button"
          className={headerButton}
          data-testid="open-browser"
          title="Un navegador con su propio perfil. Los agentes de este espacio pueden usarlo."
          onClick={() => changeLayout(openBeside(layout, { id: newId("web"), kind: "browser" }))}
        >
          Navegador
        </button>
      </span>
    </header>
  ) : null;

  return (
    <div className="grid h-full grid-cols-[272px_minmax(0,1fr)] grid-rows-[2.75rem_minmax(0,1fr)] bg-background">
      <TitlePanel
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onSearch={() => setSearchOpen(true)}
      />
      {/* Plegada, la cabecera de la conversación va en la fila del título, a su derecha (ver `header`). */}
      {headerFolded && (
        <div ref={setHeaderSlot} className="col-start-2 row-start-1 flex min-w-0 border-b border-border" />
      )}
      {sidebarOpen && (
        <Sidebar
          state={state}
          inbox={inbox}
          onAllow={(approval) =>
            void run({
              type: "resolve_approval",
              approvals: [approval],
              decision: { type: "allow", remember: null },
            })
          }
          onDeny={(approval) =>
            void run({
              type: "resolve_approval",
              approvals: [approval],
              decision: { type: "deny", message: null },
            })
          }
          onDismiss={(conversation) => void run({ type: "mark_seen", conversation })}
          onNew={newConversation}
          onNewIn={(espacio) => void startIn(espacio.carpeta_identidad)}
          onSelect={select}
          onForgetClose={() => void run({ type: "set_close_behavior", behavior: null })}
          onSettings={() => setSettings(true)}
          onNewProject={() => void openFolder()}
          onMarkAllSeen={markAllSeen}
          onRename={(conversation, title) =>
            void run({ type: "rename_conversation", conversation, title })
          }
          onPin={(conversation, pinned) => void run({ type: "set_pinned", conversation, pinned })}
          onArchive={archive}
          onMarkUnseen={(conversation) => void run({ type: "mark_unseen", conversation })}
          onMarkSeen={(conversation) => void run({ type: "mark_seen", conversation })}
          onDelete={(conversation) => void run({ type: "delete_conversation", conversation })}
          onSplit={divide}
        />
      )}

      {/* Con la barra a la vista, el contenido ocupa toda la altura a su derecha; plegada, todo el ancho bajo el título. */}
      <main
        className={`flex min-w-0 flex-col ${
          sidebarOpen ? "col-start-2 row-span-2 row-start-1" : "col-span-2 col-start-1 row-start-2"
        }`}
      >
        {state.connection.status === "lost" && state.connection.mismatch && (
          <div
            role="alert"
            data-testid="core-mismatch"
            className="m-4 mb-0 flex items-center justify-between gap-4 rounded-xl border border-error/40 bg-card p-4"
          >
            <div>
              <p className="font-medium text-error">El núcleo en marcha es de otra versión</p>
              <p className="text-base text-secondary-foreground">
                Suele pasar al instalar AgentForge con el núcleo abierto. Reinícialo para usar el de esta
                versión; si había turnos en curso, se detendrán. Detalle: {state.connection.reason}.
              </p>
            </div>
            <button
              type="button"
              className={button}
              data-testid="replace-core"
              onClick={() => void replaceAndStart()}
            >
              Reiniciar el núcleo
            </button>
          </div>
        )}
        {state.connection.status === "lost" && !state.connection.mismatch && (
          <div
            role="alert"
            data-testid="core-lost"
            className="m-4 mb-0 flex items-center justify-between gap-4 rounded-xl border border-error/40 bg-card p-4"
          >
            <div>
              <p className="font-medium text-error">El núcleo se cerró</p>
              <p className="text-base text-secondary-foreground">
                Los turnos en curso se detuvieron con él. Motivo: {state.connection.reason}.
              </p>
            </div>
            <button type="button" className={button} data-testid="restart-core" onClick={() => void start()}>
              Arrancar el núcleo
            </button>
          </div>
        )}
        {commandError && (
          <div role="alert" className="m-4 mb-0 flex items-center gap-3 text-base text-error">
            <p data-testid="command-error">{commandError.text}</p>
            {commandError.action && (
              <button
                type="button"
                className={button}
                data-testid="command-error-action"
                onClick={() => commandError.action && onAction(commandError.action)}
              >
                {ACTION_LABEL[commandError.action]}
              </button>
            )}
          </div>
        )}

        {settings ? (
          <Settings
            versions={state.connection.status === "connected" ? state.connection.versions : undefined}
            grants={state.grants}
            providers={state.providers}
            distros={state.distrosWsl}
            avisos={state.avisos}
            roles={state.roles}
            orchestratorInstructions={state.orchestratorInstructions}
            disabled={!connected}
            run={(command) => void run(command)}
            save={run}
            onClose={() => setSettings(false)}
          />
        ) : current && !choosing ? (
          <Canvas
            layout={layout}
            onChange={changeLayout}
            onClose={closeTerminalOf}
            title={(panel) => panelTitle(panel, state.terminals, current.conversacion.titulo)}
            render={(panel) => {
              if (panel.kind === "terminal") {
                return (
                  <TerminalPanel
                    id={panel.terminal}
                    info={state.terminals.find((terminal) => terminal.id === panel.terminal)}
                    onReopen={() => {
                      changeLayout(closePanel(layout, panel.id));
                      void openTerminal();
                    }}
                  />
                );
              }
              if (panel.kind === "browser") {
                return (
                  <BrowserPanel
                    key={panel.id}
                    panel={panel}
                    onUrl={(url) => changeLayout(updatePanel(layout, panel.id, { url }))}
                  />
                );
              }
              if (panel.kind === "diff") return <DiffPanel conversation={current} />;
              if (panel.kind === "files") {
                return (
                  <FilesPanel
                    conversation={current}
                    request={fileRequest}
                    onHandled={() => setFileRequest(null)}
                  />
                );
              }
              const titleOf = (conversation: string) =>
                state.conversations.find((info) => info.conversacion.id === conversation)?.conversacion
                  .titulo ?? "Conversación";
              const pane = (info: ConversationInfo) => (
                <ConversationPane
                  state={state}
                  conversation={info}
                  connected={connected}
                  run={run}
                  select={select}
                  loadThread={loadThread}
                  loadOlder={loadOlder}
                  onSettings={() => setSettings(true)}
                  onEditRoles={openRoles}
                  onOpenTerminal={() => void openTerminal()}
                  onCloseTerminal={closeTui}
                  onMode={changeMode}
                  onAddRoot={() => void addRoot()}
                  onOpenFile={openFile}
                  onReview={() => openPanel("diff")}
                />
              );
              return (
                <>
                  {sidebarOpen ? header : headerSlot && createPortal(header, headerSlot)}
                  {split ? (
                    <ChatSplit
                      root={split}
                      selected={selectedId ?? null}
                      titleOf={titleOf}
                      onChange={updateSplit}
                      onFocus={select}
                      onClose={closePane}
                      render={(leaf) => {
                        const info = state.conversations.find((c) => c.conversacion.id === leaf.conversation);
                        return info ? pane(info) : null;
                      }}
                    />
                  ) : (
                    pane(current)
                  )}
                </>
              );
            }}
          />
        ) : (
          <NewConversation
            projects={projects}
            connecting={state.connection.status === "connecting"}
            disabled={!connected}
            onProject={(project) => void startIn(project.carpeta)}
            onFolder={() => void openFolder()}
            onCancel={current ? () => setChoosing(false) : undefined}
          />
        )}
      </main>

      {confirmTui && selectedId && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-scrim p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tui-title"
            data-testid="tui-dialog"
            className="w-full max-w-md rounded-xl border border-card-border bg-card shadow-dialog p-6"
          >
            <h2 id="tui-title" className="text-lg font-medium">
              Esta conversación tiene un turno en curso
            </h2>
            <p className="mt-2 text-secondary-foreground">
              Dos procesos sobre la misma sesión se pisarían. Para abrir su terminal, hay que detener el
              turno.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                className={button}
                data-testid="tui-keep"
                onClick={() => setConfirmTui(false)}
              >
                Seguir con el turno
              </button>
              <button
                type="button"
                className={button}
                data-testid="tui-stop"
                onClick={() => {
                  setConfirmTui(false);
                  openTuiWhenIdle.current = selectedId;
                  void run({ type: "cancel_turn", conversation: selectedId });
                }}
              >
                Detener y abrir
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmFull && selectedId && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-scrim p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="full-title"
            data-testid="full-access-dialog"
            className="w-full max-w-md rounded-xl border border-card-border bg-card shadow-dialog p-6"
          >
            <h2 id="full-title" className="text-lg font-medium">
              ¿Dar acceso total en esta conversación?
            </h2>
            <p className="mt-2 text-secondary-foreground">
              {provider?.modos.find((mode) => mode.modo === "acceso_total")?.descripcion ??
                `${agentName} podrá escribir y ejecutar cualquier cosa sin preguntar.`}{" "}
              No se guarda como predeterminado.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                className={button}
                data-testid="full-access-cancel"
                onClick={() => setConfirmFull(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={button}
                data-testid="full-access-confirm"
                onClick={() => {
                  setConfirmFull(false);
                  void run({
                    type: "set_mode",
                    conversation: selectedId,
                    mode: "acceso_total",
                    confirmed: true,
                  });
                }}
              >
                Dar acceso total
              </button>
            </div>
          </div>
        </div>
      )}

      {closing && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-scrim p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="close-title"
            data-testid="close-dialog"
            className="w-full max-w-md rounded-xl border border-card-border bg-card shadow-dialog p-6"
          >
            <h2 id="close-title" className="text-lg font-medium">
              Hay trabajo en curso
            </h2>
            <p className="mt-2 text-secondary-foreground">
              Puede seguir en segundo plano aunque cierres la ventana. Al volver a abrirla, lo
              encontrarás aquí.
            </p>
            <label className="mt-4 flex items-center gap-2 text-base text-secondary-foreground">
              <input
                type="checkbox"
                data-testid="remember"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Recordar mi elección
            </label>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button type="button" className={button} onClick={() => setClosing(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className={button}
                data-testid="close-stop"
                onClick={() => void chooseClose("stop_all")}
              >
                Detener todo
              </button>
              <button
                type="button"
                autoFocus
                className={button}
                data-testid="close-keep"
                onClick={() => void chooseClose("keep_running")}
              >
                Seguir en segundo plano
              </button>
            </div>
          </div>
        </div>
      )}
      {searchOpen && (
        <SearchPalette
          state={state}
          current={current}
          projects={projects}
          commands={paletteCommands}
          onSelect={select}
          onNewIn={(folder) => void startIn(folder)}
          onOpenFile={openFile}
          onClose={() => setSearchOpen(false)}
        />
      )}
    </div>
  );
}
