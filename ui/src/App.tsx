import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApprovalCard } from "./ApprovalCard";
import { Canvas } from "./Canvas";
import { Composer } from "./Composer";
import { inboxItems, nextConversation } from "./attention";
import { ACTION_LABEL, type ErrorAction, type Problem, commandProblem, lastUserText, turnProblem } from "./errors";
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
import { providerNotice } from "./picker";
import { projectsOf } from "./projects";
import type { BridgeEvent } from "./generated/BridgeEvent";
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { Command } from "./generated/Command";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { TerminalInfo } from "./generated/TerminalInfo";
import { SearchPalette, type PaletteCommand } from "./SearchPalette";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";
import { TitlePanel } from "./TitlePanel";
import {
  approvalsOf,
  hasActiveWork,
  initialState,
  isBusy,
  providerOf,
  reducer,
  tuiOf,
  type SeqEvent,
  selectedConversation,
} from "./store";
import { BrowserPanel } from "./BrowserPanel";
import { disposeTerminal, TerminalPanel, writeTerminal } from "./TerminalPanel";
import { isFinished, taskOfConversation } from "./tasks";
import { RootsContext, TasksContext, Transcript } from "./Transcript";
import { DiffPanel, FilesPanel, type FileRequest } from "./ViewerPanels";

/** Dónde se recuerda si la barra lateral está desplegada. */
const SIDEBAR_KEY = "af.sidebar.abierta";

const PAGE = 100;
/** Las deltas se agrupan: un render por tanda, no uno por trozo. */
const BATCH_MS = 16;

/** Con la barra a la vista, la cabecera va sobre el chat y, si este se estrecha, los botones bajan de línea. */
const HEADER_OPEN =
  "flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-1.5";
const BUTTONS_OPEN = "flex flex-wrap items-center justify-end gap-1 text-[12px] whitespace-nowrap";
/** Plegada, comparte fila con el panel del título (44 px fijos): no baja de línea, los botones se desplazan. */
const HEADER_FOLDED = "flex h-full min-w-0 flex-1 items-center gap-x-3 px-5";
const BUTTONS_FOLDED =
  "flex min-w-0 items-center justify-end gap-1 overflow-x-auto text-[12px] whitespace-nowrap [scrollbar-width:none]";

const headerButton =
  "rounded-control px-2 py-1 text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-50";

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
  "rounded-control border border-line-strong bg-raised px-3 py-1.5 text-[13px] font-medium hover:bg-hover disabled:opacity-50";

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [closing, setClosing] = useState(false);
  const [remember, setRemember] = useState(false);
  const [commandError, setCommandError] = useState<Problem | null>(null);
  const [settings, setSettings] = useState(false);
  /** La pantalla de elegir proyecto para una conversación nueva. */
  const [choosing, setChoosing] = useState(false);
  const [confirmFull, setConfirmFull] = useState(false);
  const [confirmTui, setConfirmTui] = useState(false);
  /** Lo último de cada espacio, sin esperar a que vuelva del núcleo. */
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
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
  const running = current?.turn.state === "running";

  // Al abrir una conversación, y al terminar su turno: lo guardado es la versión definitiva.
  useEffect(() => {
    if (selectedId && !running) void loadThread(selectedId);
  }, [selectedId, running, loadThread]);

  // Con un turno en curso, al abrirla también hay que traer lo que ya llegó.
  const thread = selectedId ? state.threads[selectedId] : undefined;
  const threadLoaded = thread !== undefined;
  useEffect(() => {
    if (selectedId && running && !threadLoaded) void loadThread(selectedId);
  }, [selectedId, running, threadLoaded, loadThread]);

  const select = useCallback((conversation: string) => {
    setCommandError(null);
    setSettings(false);
    setChoosing(false);
    dispatch({ type: "select", conversation });
    void send({ type: "mark_seen", conversation });
  }, []);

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
  useEffect(() => {
    if (!state.selected && newest) select(newest);
  }, [state.selected, newest, select]);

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

  const loadOlder = async () => {
    if (!selectedId) return;
    const before = state.threads[selectedId]?.messages[0]?.id ?? null;
    const result = await send({
      type: "get_messages",
      conversation: selectedId,
      before,
      limit: PAGE,
    });
    if (result.type === "messages") {
      dispatch({
        type: "older",
        conversation: selectedId,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  };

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
  const pendingApprovals = approvalsOf(state, selectedId);
  const provider = providerOf(state, current);
  const agentName = provider?.nombre ?? "La CLI";
  const problem = current ? turnProblem(current.turn, agentName) : null;
  const retryText = lastUserText(thread?.messages);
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
  // Si el turno ya falló por la sesión, su recuadro lo dice con su botón: el aviso del proveedor sobra.
  const notice = problem?.action === "terminal" ? null : providerNotice(provider);
  const tui = tuiOf(state, selectedId);
  const firstRoot = current?.conversacion.raices[0];
  const removeRoot = useCallback(
    (root: string) => {
      if (selectedId) void run({ type: "remove_root", conversation: selectedId, root });
    },
    [run, selectedId],
  );
  const rootIds = current?.conversacion.raices.map((root) => root.id).join("|") ?? "";
  const locked = !connected || !current || isBusy(current.turn);
  const roots = useMemo(
    () => ({ roots: rootIds.split("|"), locked, onRemove: removeRoot }),
    [rootIds, locked, removeRoot],
  );
  const conversations = state.conversations;
  const providers = state.providers;
  const tasks = useMemo(
    () => ({
      tasks: state.tareas,
      titleOf: (id: string) =>
        conversations.find((info) => info.conversacion.id === id)?.conversacion.titulo ?? "Worker",
      agentName: (agent: string) =>
        providers.find((provider) => provider.id === agent)?.nombre ?? agent,
      disabled: !connected,
      onOpen: select,
      onCancel: (task: string) => void run({ type: "cancel_task", task }),
    }),
    [state.tareas, conversations, providers, connected, select, run],
  );
  // El hilo de un worker lo escribe su orquestador: aquí solo se mira.
  const workerTask = taskOfConversation(state.tareas, selectedId);
  const orchestrator = workerTask
    ? state.conversations.find((info) => info.conversacion.id === workerTask.orquestador)
    : undefined;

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
      <h2 className="min-w-0 flex-1 basis-32 truncate text-[13px] font-medium" data-testid="title">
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
    <div className="grid h-full grid-cols-[272px_minmax(0,1fr)] grid-rows-[2.75rem_minmax(0,1fr)] bg-canvas">
      <TitlePanel
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onSearch={() => setSearchOpen(true)}
      />
      {/* Plegada, la cabecera de la conversación va en la fila del título, a su derecha (ver `header`). */}
      {headerFolded && (
        <div ref={setHeaderSlot} className="col-start-2 row-start-1 flex min-w-0 border-b border-line" />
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
            className="m-4 mb-0 flex items-center justify-between gap-4 rounded-card border border-danger/40 bg-surface p-4"
          >
            <div>
              <p className="font-medium text-danger">El núcleo en marcha es de otra versión</p>
              <p className="text-[13px] text-ink-soft">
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
            className="m-4 mb-0 flex items-center justify-between gap-4 rounded-card border border-danger/40 bg-surface p-4"
          >
            <div>
              <p className="font-medium text-danger">El núcleo se cerró</p>
              <p className="text-[13px] text-ink-soft">
                Los turnos en curso se detuvieron con él. Motivo: {state.connection.reason}.
              </p>
            </div>
            <button type="button" className={button} data-testid="restart-core" onClick={() => void start()}>
              Arrancar el núcleo
            </button>
          </div>
        )}
        {commandError && (
          <div role="alert" className="m-4 mb-0 flex items-center gap-3 text-[13px] text-danger">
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
            disabled={!connected}
            run={(command) => void run(command)}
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
              return (
          <>
            {sidebarOpen ? header : headerSlot && createPortal(header, headerSlot)}
            <RootsContext.Provider value={roots}>
              <TasksContext.Provider value={tasks}>
                <Transcript thread={thread} running={running} onLoadOlder={() => void loadOlder()} />
              </TasksContext.Provider>
            </RootsContext.Provider>
            {current.turn.state === "queued" && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <div
                  role="status"
                  data-testid="turn-queued"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span className="min-w-0 break-words">{current.turn.reason}</span>
                  {current.turn.can_use_worktree && (
                    <button
                      type="button"
                      className={button}
                      data-testid="use-worktree"
                      disabled={!connected}
                      title="Empieza desde el último commit: no incluye los cambios sin confirmar."
                      onClick={() =>
                        void run({ type: "use_worktree", conversation: current.conversacion.id })
                      }
                    >
                      Usar un worktree
                    </button>
                  )}
                </div>
              </div>
            )}
            {firstRoot?.estado_config === "sin_cargar" && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <div
                  role="status"
                  data-testid="repo-config-notice"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span className="min-w-0">
                    Este repositorio tiene {firstRoot.elementos_config.join(", ")}: ¿cargarlos? Hasta
                    entonces no se ejecuta nada de eso, y sus instrucciones llegan igualmente.
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      className={button}
                      data-testid="repo-config-skip"
                      disabled={!connected}
                      onClick={() =>
                        void run({
                          type: "set_repo_config",
                          conversation: current.conversacion.id,
                          load: false,
                        })
                      }
                    >
                      No cargar
                    </button>
                    <button
                      type="button"
                      className={button}
                      data-testid="repo-config-load"
                      disabled={!connected}
                      onClick={() =>
                        void run({
                          type: "set_repo_config",
                          conversation: current.conversacion.id,
                          load: true,
                        })
                      }
                    >
                      Cargar
                    </button>
                  </span>
                </div>
              </div>
            )}
            {provider?.aviso && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <p
                  role="status"
                  data-testid="agent-warning"
                  className="flex gap-2 rounded-control border border-attention-line bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span aria-hidden className="text-attention">
                    ⚠
                  </span>
                  {provider.aviso}
                </p>
              </div>
            )}
            {notice && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <p
                  role="status"
                  data-testid="provider-notice"
                  className="rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  {notice}
                </p>
              </div>
            )}
            {problem && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <div
                  role="alert"
                  className="flex items-center gap-3 rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  <p data-testid="turn-problem" className="min-w-0 flex-1">
                    {problem.text}
                  </p>
                  {problem.action && (problem.action !== "retry" || retryText) && (
                    <button
                      type="button"
                      className={button}
                      data-testid="turn-problem-action"
                      disabled={!connected}
                      onClick={() => problem.action && onAction(problem.action)}
                    >
                      {ACTION_LABEL[problem.action]}
                    </button>
                  )}
                </div>
              </div>
            )}
            <ApprovalCard
              key={pendingApprovals[0]?.id}
              approvals={pendingApprovals}
              agentName={agentName}
              disabled={!connected}
              onResolve={(approvals, decision) =>
                void run({ type: "resolve_approval", approvals, decision })
              }
            />
            {tui && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <div
                  role="status"
                  data-testid="tui-open"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span className="min-w-0">
                    Esta conversación sigue en su terminal. Ciérrala para volver a escribir aquí.
                  </span>
                  <button
                    type="button"
                    className={button}
                    data-testid="tui-close"
                    onClick={() => {
                      const panel = allOf(layout).find((candidate) => candidate.terminal === tui.id);
                      if (panel) closeTerminalOf(panel);
                      else void run({ type: "close_terminal", terminal: tui.id });
                    }}
                  >
                    Cerrar la terminal
                  </button>
                </div>
              </div>
            )}
            {workerTask ? (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-5">
                <div
                  role="status"
                  data-testid="worker-thread"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line-strong bg-surface px-4 py-3 text-[13px] text-ink-soft"
                >
                  <span className="min-w-0">
                    Hilo de un worker: lo lleva{" "}
                    {orchestrator ? (
                      <button
                        type="button"
                        data-testid="worker-orchestrator"
                        onClick={() => select(orchestrator.conversacion.id)}
                        className="text-ink underline"
                      >
                        {orchestrator.conversacion.titulo}
                      </button>
                    ) : (
                      "su orquestador"
                    )}
                    , y aquí solo se mira.
                  </span>
                  {!isFinished(workerTask.estado) && (
                    <button
                      type="button"
                      className={button}
                      data-testid="worker-stop"
                      disabled={!connected}
                      onClick={() => void run({ type: "cancel_task", task: workerTask.id })}
                    >
                      Detener
                    </button>
                  )}
                </div>
              </div>
            ) : (
            <Composer
              key={current.conversacion.id}
              locked={tui !== undefined}
              conversation={current}
              provider={provider}
              providers={state.providers}
              presets={state.presets}
              favorites={state.favorites}
              onPick={(agent, model) =>
                void run({ type: "set_agent", conversation: current.conversacion.id, agent, model })
              }
              onFavorite={(proveedor, modelo, favorito) =>
                void run({ type: "set_favorite", proveedor, modelo, favorito })
              }
              onSavePreset={(nombre) =>
                void run({
                  type: "save_preset",
                  nombre,
                  proveedor: current.conversacion.agente,
                  modelo: current.conversacion.modelo,
                })
              }
              onRemovePreset={(preset) => void run({ type: "remove_preset", preset })}
              onRefresh={() => void run({ type: "refresh_providers" })}
              disabled={!connected}
              onSend={async (text, attachments) => {
                const result = await run({
                  type: "send_message",
                  conversation: current.conversacion.id,
                  text,
                  attachments,
                });
                return result.type !== "error";
              }}
              onStop={() =>
                void run({ type: "cancel_turn", conversation: current.conversacion.id })
              }
              onMode={changeMode}
              onAddRoot={() => void addRoot()}
              onRemoveRoot={removeRoot}
              onGitInit={(root) =>
                void run({ type: "git_init", conversation: current.conversacion.id, root })
              }
              onRepoConfig={(load) =>
                void run({ type: "set_repo_config", conversation: current.conversacion.id, load })
              }
              onWorkMode={(forma, trabajadores) =>
                void run({
                  type: "set_work_mode",
                  conversation: current.conversacion.id,
                  forma,
                  trabajadores,
                })
              }
            />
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
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tui-title"
            data-testid="tui-dialog"
            className="w-full max-w-md rounded-card border border-line-strong bg-raised p-6"
          >
            <h2 id="tui-title" className="text-[15px] font-medium">
              Esta conversación tiene un turno en curso
            </h2>
            <p className="mt-2 text-ink-soft">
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
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="full-title"
            data-testid="full-access-dialog"
            className="w-full max-w-md rounded-card border border-line-strong bg-raised p-6"
          >
            <h2 id="full-title" className="text-[15px] font-medium">
              ¿Dar acceso total en esta conversación?
            </h2>
            <p className="mt-2 text-ink-soft">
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
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="close-title"
            data-testid="close-dialog"
            className="w-full max-w-md rounded-card border border-line-strong bg-raised p-6"
          >
            <h2 id="close-title" className="text-[15px] font-medium">
              Hay trabajo en curso
            </h2>
            <p className="mt-2 text-ink-soft">
              Puede seguir en segundo plano aunque cierres la ventana. Al volver a abrirla, lo
              encontrarás aquí.
            </p>
            <label className="mt-4 flex items-center gap-2 text-[13px] text-ink-soft">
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
