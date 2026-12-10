import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "./Canvas";
import { ChatSplit } from "./ChatSplit";
import { ConversationPane } from "./ConversationPane";
import { loadDraft } from "./drafts";
import { MultiRunDialog } from "./MultiRunDialog";
import { MultiRunView } from "./MultiRunView";
import { laneSummary } from "./multirun";
import { inboxItems, nextConversation } from "./attention";
import { runningAction } from "./actions";
import { ACTION_LABEL, type ErrorAction, type Problem, commandProblem, lastUserText } from "./errors";
import type { AccionProyecto } from "./generated/AccionProyecto";
import { AnthillPanel } from "./AnthillPanel";
import type { ConversationInfo } from "./generated/ConversationInfo";
import {
  type Editor,
  browserClose,
  closeWindow,
  focusWindow,
  initialLink,
  listEditors,
  miniSetShortcut,
  miniToggle,
  openInEditor,
  openInExplorer,
  pickFolder,
  saveTextFile,
  send,
} from "./core";
import { MINI_SHORTCUT_KEY } from "./miniChatView";
import { useCore } from "./useCore";
import { openInMenuItems } from "./openIn";
import { shellTerminal } from "./shellMode";
import { conversationToMarkdown, exportFileName } from "./exportMarkdown";
import type { Mensaje } from "./generated/Mensaje";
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
import { ScheduledTasks } from "./ScheduledTasks";
import { projectsOf } from "./projects";
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { Command } from "./generated/Command";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { TerminalInfo } from "./generated/TerminalInfo";
import { SearchPalette, type PaletteCommand } from "./SearchPalette";
import type { SearchMode } from "./search";
import { Settings, type SettingsSection } from "./Settings";
import { Sidebar } from "./Sidebar";
import { espacioName, hasGit } from "./sidebarView";
import { NewWorktreeDialog } from "./NewWorktreeDialog";
import { IntegrateDialog } from "./IntegrateDialog";
import { loadWidth, saveWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_STEP, clampWidth, shownWidth } from "./sidebarWidth";
import { back as historyBack, current as historyCurrent, emptyHistory, forward as historyForward, visit } from "./history";
import { GitPanel } from "./GitPanel";
import { GithubPanel } from "./GithubPanel";
import {
  IconAnthill,
  IconBolt,
  IconCode,
  IconCommit,
  IconDiff,
  IconFile,
  IconLanguage,
  IconNotes,
  IconOpenInNew,
  IconRoute,
  IconStop,
  IconTerminal,
} from "./icons";
import { Toolbar } from "./Toolbar";
import { Button } from "./ui/Button";
import { confirmationFor, type PendingPermission } from "./permissions";
import { PermissionDialog } from "./PermissionDialog";
import { Dialog } from "./ui/Dialog";
import { IconButton } from "./ui/IconButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { Switch } from "./ui/Switch";
import { Sash } from "./ui/Sash";
import { useToast } from "./ui/Toast";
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
import {
  hasActiveWork,
  initialState,
  isBusy,
  providerOf,
  selectedConversation,
  type State,
} from "./store";
import { BrowserPanel } from "./BrowserPanel";
import { shortcutLabel, useShortcut } from "./shortcuts";
import { disposeTerminal, TerminalPanel, writeTerminal } from "./TerminalPanel";
import { DiffPanel, FilesPanel, type FileRequest } from "./ViewerPanels";
import { KnowledgePanel } from "./KnowledgePanel";
import { WalkthroughPanel } from "./WalkthroughPanel";

/** Dónde se recuerda si la barra lateral está desplegada. */
const SIDEBAR_KEY = "af.sidebar.abierta";

const PAGE = 100;
/** Los mensajes que se piden de un carril para su tarjeta: basta con los últimos. */
const LANE_MESSAGES = 5;
/** Exportar pide la conversación entera por páginas, como mucho estas. */
const EXPORT_MAX_REQUESTS = 200;

/** Lo que tarda en asomar la barra plegada al acercar el ratón al borde (motion.md: retardo de 330 ms). */
const PEEK_DELAY_MS = 330;
/** Lo que dura su salida, antes de quitarla (motion.md: 160 ms). */
const PEEK_EXIT_MS = 160;

/** El tamaño de una terminal nueva, a media ventana: la TUI no debe pintarse dos veces al abrir. */
export function guessTerminalSize(): { cols: number; rows: number } {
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
    case "walkthrough":
      return "Recorrido";
    case "files":
      return "Archivos";
    case "browser":
      return "Navegador";
    case "knowledge":
      return "Proyecto";
    case "git":
      return "Git";
    case "github":
      return "GitHub";
    case "anthill":
      return "Anthill";
    case "terminal":
      return terminals.find((terminal) => terminal.id === panel.terminal)?.titulo ?? "Terminal";
  }
}

export function App() {
  const onCloseRequestedRef = useRef<() => void>(() => {});
  const latest = useRef<State>(initialState);

  const { state, dispatch, loadThread, start, replaceAndStart } = useCore({
    onCloseRequested: () => onCloseRequestedRef.current(),
    onTerminalOutput: writeTerminal,
    onConnected: async () => {
      const link = await initialLink();
      if (link) dispatch({ type: "select", conversation: link });
      const selected = link ?? latest.current.selected;
      if (selected) await loadThread(selected);
      performance.mark("core-connected");
    },
  });
  latest.current = state;
  const [closing, setClosing] = useState(false);
  const [remember, setRemember] = useState(false);
  const [commandError, setCommandError] = useState<Problem | null>(null);
  /** Ajustes, abierto en una sección, o cerrado. Es un diálogo sobre la ventana (inventory.md, 11). */
  const [settings, setSettingsSection] = useState<SettingsSection | null>(null);
  const setSettings = useCallback((open: boolean | SettingsSection) => {
    setSettingsSection(open === true ? "permisos" : open === false ? null : open);
  }, []);
  /** Ajustes, ya en sus roles. */
  const openRoles = useCallback(() => setSettings("roles"), [setSettings]);
  /** La pantalla de elegir proyecto para una conversación nueva. */
  const [choosing, setChoosing] = useState(false);
  /** La pantalla de tareas programadas. */
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [pendingPermission, setPendingPermission] = useState<PendingPermission | null>(null);
  const [confirmTui, setConfirmTui] = useState(false);
  /** El lanzador de multi-runs, sobre la conversación elegida. */
  const [multiRun, setMultiRun] = useState(false);
  /** Con qué texto se abre el lanzador, y a quién se avisa al cerrarlo de si se lanzó. */
  const multiRunFrom = useRef<{ text: string; done: ((launched: boolean) => void) | null }>({ text: "", done: null });
  const openMultiRun = useCallback((text: string, done: ((launched: boolean) => void) | null) => {
    multiRunFrom.current.done?.(false);
    multiRunFrom.current = { text, done };
    setMultiRun(true);
  }, []);
  /** El multi-run cuya vista de comparación ocupa `main`. Con él abierto no hay conversación elegida. */
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const closeMultiRun = (launched: boolean) => {
    const { done } = multiRunFrom.current;
    multiRunFrom.current = { text: "", done: null };
    setMultiRun(false);
    done?.(launched);
  };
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
  /** Se abre la terminal en cuanto el turno que se detuvo termine, con su orden preparada si la había. */
  const openTuiWhenIdle = useRef<{ conversation: string; initialCommand?: string } | null>(null);
  /** El botón de las acciones del proyecto y si su menú está abierto. */
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  /** Los editores conocidos instalados en el sistema. */
  const [editors, setEditors] = useState<Editor[]>([]);
  useEffect(() => {
    void listEditors().then(setEditors, () => setEditors([]));
  }, []);
  const openInTrigger = useRef<HTMLButtonElement>(null);
  const [openInOpen, setOpenInOpen] = useState(false);

  /** Barra lateral desplegada (se recuerda). La franja de herramientas no depende de ella. */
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

  /** Ancho de la barra lateral (se recuerda) y el de la ventana, que puede estrecharla. */
  const [sidebarWidth, setSidebarWidthState] = useState(loadWidth);
  const setSidebarWidth = useCallback((width: number) => {
    const next = clampWidth(width);
    setSidebarWidthState(next);
    saveWidth(next);
  }, []);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const shownSidebar = shownWidth(sidebarWidth, viewport);

  /** Con la barra plegada, se asoma sobre el contenido al acercar el ratón al borde izquierdo. */
  const [peek, setPeek] = useState<"off" | "in" | "leaving">("off");
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek("in"), PEEK_DELAY_MS);
  };
  const cancelPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
  };
  const endPeek = () => {
    cancelPeek();
    setPeek((now) => (now === "in" ? "leaving" : now));
    peekTimer.current = setTimeout(() => setPeek("off"), PEEK_EXIT_MS);
  };
  useEffect(() => {
    if (sidebarOpen) {
      cancelPeek();
      setPeek("off");
    }
  }, [sidebarOpen]);

  /** El buscador (Ctrl+K o el botón de la lupa). */
  /** El buscador, abierto en un modo, o cerrado. */
  const [searchMode, setSearchMode] = useState<SearchMode | null>(null);
  const searchOpen = searchMode !== null;
  /** El archivo que el buscador pidió abrir en el panel de archivos, hasta que el panel lo atiende. */
  const [fileRequest, setFileRequest] = useState<FileRequest | null>(null);

  /** La conversación cuyo título se está editando en la barra lateral (`/rename` sin título la enfoca). */
  const [editingTitle, setEditingTitle] = useState<string | null>(null);

  const toast = useToast();

  const run = useCallback(async (command: Command) => {
    const result = await send(command);
    setCommandError(commandProblem(result));
    return result;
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
  onCloseRequestedRef.current = onCloseRequested;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(MINI_SHORTCUT_KEY);
      if (saved) {
        void miniSetShortcut(saved).catch(() => {
          try {
            localStorage.removeItem(MINI_SHORTCUT_KEY);
          } catch {
            /* sin almacenamiento */
          }
        });
      }
    } catch {
      /* sin almacenamiento */
    }
  }, []);

  const current = selectedConversation(state);
  const selectedId = current?.conversacion.id;

  // Atrás y adelante: las conversaciones que se han mirado, en esta ventana.
  // Se apunta antes de pintar: un atajo pulsado justo después de elegir ya ve el historial nuevo.
  const [history, setHistory] = useState(emptyHistory);
  useLayoutEffect(() => {
    if (selectedId) setHistory((old) => visit(old, selectedId));
  }, [selectedId]);
  const exists = (id: string) => state.conversations.some((info) => info.conversacion.id === id);
  const previous = historyBack(history, exists);
  const following = historyForward(history, exists);

  // Elegir una conversación con la división abierta la pone en el panel enfocado, salvo que ya se vea en otro.
  const select = useCallback(
    (conversation: string) => {
      setCommandError(null);
      setSettings(false);
      setChoosing(false);
      setScheduledOpen(false);
      setOpenGroup(null);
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

  // Ctrl+Mayús+J: lo siguiente que te necesita.
  const jump = useRef(() => {});
  jump.current = () => {
    const next = nextConversation(inbox, selectedId ?? null);
    if (next) select(next);
  };
  // Atrás y adelante leen siempre el historial de este render.
  const navigate = useRef((_direction: -1 | 1) => {});
  navigate.current = (direction) => {
    const next = direction < 0 ? previous : following;
    const id = next && historyCurrent(next);
    if (!next || !id) return;
    setHistory(next);
    select(id);
  };
  /**
   * Alt + ↑ y Alt + ↓: la conversación de encima o de debajo en la barra lateral, tal como se ve (con sus
   * proyectos plegados y sus filtros). Plegada la barra, no hay orden que seguir.
   */
  const stepConversation = (direction: -1 | 1) => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('#sidebar [data-testid="conversation"]'));
    const at = rows.findIndex((row) => row.getAttribute("aria-current") === "true");
    const next = rows[at < 0 ? 0 : at + direction];
    if (!next) return false;
    next.click();
  };
  // Atajos (shortcuts.ts): cada uno lo atiende quien sabe hacerlo; estos son los de la ventana. Con el buscador
  // abierto solo cuentan los suyos (Ctrl+K vuelve a él; Ctrl+P y Ctrl+Mayús+P cambian de modo dentro).
  useShortcut("search", () => setSearchMode((mode) => mode ?? "conversations"), { modal: true });
  useShortcut("search-files", () => setSearchMode("files"));
  useShortcut("commands", () => setSearchMode("commands"));
  useShortcut("back", () => navigate.current(-1));
  useShortcut("forward", () => navigate.current(1));
  useShortcut("previous-conversation", () => stepConversation(-1));
  useShortcut("next-conversation", () => stepConversation(1));
  useShortcut("next-attention", () => jump.current());
  useShortcut("toggle-sidebar", () => setSidebarOpen((open) => !open));
  useShortcut("settings", () => setSettings(true));
  useShortcut("shortcuts", () => setSettings("atajos"));
  useShortcut("new-conversation", () => {
    if (latest.current.connection.status !== "connected") return false;
    newConversation();
  });
  useShortcut("archive", () => {
    const id = latest.current.selected;
    if (!id || latest.current.connection.status !== "connected") return false;
    void archive(id, true);
  });
  useShortcut("pin", () => {
    const id = latest.current.selected;
    const info = latest.current.conversations.find((candidate) => candidate.conversacion.id === id);
    if (!info || latest.current.connection.status !== "connected") return false;
    void run({ type: "set_pinned", conversation: info.conversacion.id, pinned: !info.conversacion.fijada });
  });
  useShortcut("terminal", () => {
    if (!current || latest.current.connection.status !== "connected") return false;
    showCanvas();
    void openTerminal();
  });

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
    // Con la vista de un multi-run abierta no hay conversación elegida, y así se queda.
    if (!state.selected && !openGroup && target) select(target);
  }, [state.selected, openGroup, inSplit, newest, select]);

  // La vista de un multi-run: elegirla quita la conversación elegida.
  const showGroup = useCallback(
    (grupo: string) => {
      setCommandError(null);
      setSettings(false);
      setChoosing(false);
      setOpenGroup(grupo);
      dispatch({ type: "select", conversation: null });
    },
    [setSettings],
  );
  const group = openGroup ? state.multiRuns.find((known) => known.id === openGroup) : undefined;
  // Tras conservar o descartar, el grupo ya no existe: llega por evento, y la vista se cierra.
  useEffect(() => {
    if (openGroup && state.connection.status === "connected" && !group) setOpenGroup(null);
  }, [openGroup, group, state.connection.status]);
  /** «Claude Code» y «Sonnet»: los nombres de la CLI y del modelo de un carril, para su tarjeta. */
  const laneNames = (agente: string, modelo: string | null) => {
    const provider = state.providers.find((known) => known.id === agente);
    return {
      agent: provider?.nombre ?? agente,
      model: modelo === null ? null : (provider?.modelos.find((known) => known.id === modelo)?.nombre ?? modelo),
    };
  };
  const summaries = group
    ? group.carriles.map((lane) => ({
        ...laneSummary(
          lane,
          state.conversations.find((info) => info.conversacion.id === lane.conversacion),
          state.threads[lane.conversacion]?.messages,
          state.approvals,
        ),
        ...laneNames(lane.agente, lane.modelo),
      }))
    : [];
  // Cuántos carriles siguen trabajando: cuando baja, uno terminó y su tarjeta necesita sus mensajes.
  const busyLanes = summaries.filter(
    (summary) => summary.attention === "working" || summary.attention === "blocked",
  ).length;
  useEffect(() => {
    if (!openGroup) return;
    const lanes = latest.current.multiRuns.find((known) => known.id === openGroup)?.carriles ?? [];
    // Los hilos ya cargados se mantienen al día con los eventos: solo se piden los que faltan.
    for (const { conversacion: conversation } of lanes) {
      if (latest.current.threads[conversation]) continue;
      void send({ type: "get_messages", conversation, before: null, limit: LANE_MESSAGES }).then((result) => {
        if (result.type === "messages") {
          dispatch({ type: "messages", conversation, messages: result.messages, hasMore: result.has_more });
        }
      });
    }
  }, [openGroup, busyLanes]);
  /** Conserva un carril y lo abre. Si el núcleo lo rechaza, su mensaje sale arriba. */
  const keepLane = async (grupo: string, conversation: string) => {
    const result = await run({ type: "keep_lane", grupo, conversation });
    if (result.type !== "error") select(conversation);
  };
  const discardGroup = async (grupo: string) => {
    const result = await run({ type: "discard_multi_run", grupo });
    if (result.type !== "error") setOpenGroup(null);
  };
  const fuseMultiRun = async (agente: string, modelo: string | null) => {
    if (!openGroup) return;
    const result = await run({ type: "fuse_multi_run", grupo: openGroup, agente, modelo });
    if (result.type === "conversation") {
      setOpenGroup(null);
      select(result.info.conversacion.id);
    }
  };

  const createIn = async (folder: string) => {
    const result = await run({ type: "create_conversation", folder });
    if (result.type === "conversation") select(result.info.conversacion.id);
  };

  const openFolder = async () => {
    const folder = await pickFolder();
    if (folder) await createIn(folder);
  };

  /** «Nuevo chat»: una conversación sin proyecto, en una carpeta propia que pone el núcleo. */
  const newChat = async () => {
    const result = await run({ type: "create_chat" });
    if (result.type === "conversation") select(result.info.conversacion.id);
  };

  /** El «+» de un proyecto: siempre una conversación nueva en su carpeta. */
  const startIn = async (folder: string | null) => {
    if (folder) await createIn(folder);
    else await openFolder();
  };

  const projects = useMemo(() => projectsOf(state), [state.espacios, state.conversations]);
  /** El proyecto del diálogo «Nuevo worktree», o `null`. */
  const [worktreeFor, setWorktreeFor] = useState<string | null>(null);
  const worktreeProject = worktreeFor ? projects.find((project) => project.espacio.id === worktreeFor) : undefined;
  /** El worktree del diálogo «Integrar en el proyecto», o `null`. */
  const [integrateFor, setIntegrateFor] = useState<string | null>(null);
  const integrateWorktree = integrateFor
    ? projects
        .flatMap((project) => [project, ...project.worktrees])
        .find((worktree) => worktree.espacio.id === integrateFor)
    : undefined;
  /** El proyecto de la conversación abierta, si en él se puede crear un worktree: tiene Git y no es un worktree. */
  const worktreeHome = (() => {
    const espacio = current && state.espacios.find((known) => known.id === current.conversacion.espacio);
    return espacio && !espacio.chats && espacio.worktree_de === null && hasGit(espacio, state.conversations)
      ? espacio
      : undefined;
  })();

  /** «Nueva conversación»: con proyectos conocidos se elige uno; sin ninguno, solo queda elegir carpeta. */
  const newConversation = () => {
    if (projects.length === 0) {
      void openFolder();
      return;
    }
    setSettings(false);
    setScheduledOpen(false);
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

  /** Guarda la conversación entera como Markdown, donde diga el usuario. */
  const exportConversation = async (id: string) => {
    const info = latest.current.conversations.find((candidate) => candidate.conversacion.id === id);
    if (!info) return;
    // Las páginas llegan de la más reciente a la más antigua: cada una va delante de las anteriores.
    let messages: Mensaje[] = [];
    let before: string | null = null;
    for (let request = 0; request < EXPORT_MAX_REQUESTS; request++) {
      const result = await send({ type: "get_messages", conversation: id, before, limit: PAGE });
      if (result.type !== "messages") {
        toast({
          tone: "error",
          title: "No se pudo exportar la conversación",
          description: commandProblem(result)?.text,
        });
        return;
      }
      messages = [...result.messages, ...messages];
      if (!result.has_more || result.messages.length === 0) break;
      before = result.messages[0].id;
    }
    const providers = latest.current.providers;
    const agentNameOf = (agent: string) =>
      providers.find((candidate) => candidate.id === agent)?.nombre ?? agent;
    const text = conversationToMarkdown(info, messages, agentNameOf);
    try {
      const path = await saveTextFile(exportFileName(info.conversacion.titulo, new Date()), text);
      if (path) toast({ tone: "success", title: `Conversación guardada en ${path}` });
    } catch (error) {
      toast({ tone: "error", title: "No se pudo exportar la conversación", description: String(error) });
    }
  };

  const chooseClose = async (behavior: CloseBehavior) => {
    setClosing(false);
    if (remember) await send({ type: "set_close_behavior", behavior });
    await closeAccordingTo(behavior);
  };

  const changeMode = (mode: ModoPermisos, preset: string | null, agent: string | null) => {
    if (!selectedId) return;
    // Un preajuste que pide confirmación se pide en cada conversación: `Acceso total`, un perfil descubierto
    // o un agente de sesión que no es `build` ni `plan`.
    const pending = confirmationFor(providerOf(state, current), mode, preset, agent);
    if (pending) {
      setPendingPermission(pending);
      return;
    }
    void run({ type: "set_mode", conversation: selectedId, mode, confirmed: false, preset, session_agent: agent });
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

  const runInShell = async (command: string): Promise<boolean> => {
    if (!espacioId || !current) return false;
    const existing = shellTerminal(latest.current.terminals, espacioId);
    let id: string;
    if (existing) {
      id = existing.id;
    } else {
      const result = await run({
        type: "open_terminal",
        espacio: espacioId,
        cwd: current.conversacion.raices[0].ruta,
        ...guessTerminalSize(),
      });
      if (result.type !== "terminal") return false;
      id = result.info.id;
    }
    openPanel("terminal", id);
    const inputResult = await run({
      type: "terminal_input",
      terminal: id,
      data: command + "\r",
    });
    return inputResult.type !== "error";
  };

  const openTui = async (conversation: string, initialCommand?: string) => {
    const result = await run({
      type: "open_tui",
      conversation,
      initial_command: initialCommand ?? null,
      ...guessTerminalSize(),
    });
    if (result.type === "terminal") openPanel("terminal", result.info.id);
  };

  const requestTui = (initialCommand?: string) => {
    if (!current) return;
    // Como onClick de botón llega el evento de ratón: solo vale una orden de verdad (PP-08).
    const orden = typeof initialCommand === "string" && initialCommand.trim() ? initialCommand : undefined;
    if (isBusy(current.turn)) {
      setConfirmTui(true);
      openTuiWhenIdle.current = { conversation: current.conversacion.id, initialCommand: orden };
    } else void openTui(current.conversacion.id, orden);
  };

  // «Detener y abrir»: la terminal se abre cuando el turno ya no está en curso.
  const busyNow = current ? isBusy(current.turn) : false;
  // biome-ignore lint: solo debe mirar cuando cambia si está ocupada.
  useEffect(() => {
    const waiting = openTuiWhenIdle.current;
    if (waiting && waiting.conversation === selectedId && !busyNow) {
      openTuiWhenIdle.current = null;
      void openTui(waiting.conversation, waiting.initialCommand);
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
  // El botón del aviso de un comando que falló: lo mismo que el de un turno fallido, sobre la conversación enfocada.
  const retryText = lastUserText(current ? state.threads[current.conversacion.id]?.messages : undefined);
  const onAction = (action: ErrorAction) => {
    // El límite de uso y el inicio de sesión se miran en los proveedores.
    if (action === "settings") setSettings("proveedores");
    else if (action === "terminal") void openTerminal();
    else if (current && retryText) {
      void run({
        type: "send_message",
        conversation: current.conversacion.id,
        text: retryText,
        attachments: [],
        command_source: null,
      });
    }
  };
  /** Cierra la terminal donde seguía la CLI de una conversación. */
  const closeTui = (terminal: string) => {
    const panel = allOf(layout).find((candidate) => candidate.terminal === terminal);
    if (panel) closeTerminalOf(panel);
    else void run({ type: "close_terminal", terminal });
  };

  /** Abre un panel de navegador nuevo en esa dirección. */
  const openBrowserAt = (url: string) => {
    showCanvas();
    changeLayout(openBeside(latestLayout.current, { id: newId("web"), kind: "browser", url }));
  };

  /** Si la terminal es de una acción que, en su proyecto, abre la dirección que escriba. */
  const opensUrl = (terminal: TerminalInfo | undefined) =>
    Boolean(
      terminal?.accion &&
        state.espacios
          .find((candidate) => candidate.id === terminal.espacio)
          ?.acciones.find((accion) => accion.id === terminal.accion)?.abrir_url,
    );

  /** Lanza una acción del proyecto en una terminal de la carpeta de la conversación y abre su panel. */
  const runAction = async (accion: AccionProyecto) => {
    if (!espacioId || !current) return;
    const result = await run({
      type: "run_project_action",
      espacio: espacioId,
      accion: accion.id,
      cwd: current.conversacion.raices[0].ruta,
      ...guessTerminalSize(),
    });
    if (result.type === "terminal") openPanel("terminal", result.info.id);
  };

  /** Detiene una acción en marcha: lo mismo que cerrar su terminal. */
  const stopAction = (terminal: TerminalInfo) => closeTui(terminal.id);

  /** Las acciones del proyecto abierto, cada una con su terminal si está en marcha. */
  const projectActions = (espacio?.acciones ?? []).map((accion) => ({
    accion,
    running: espacioId ? runningAction(state.terminals, espacioId, accion.id) : undefined,
  }));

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
    setScheduledOpen(false);
  };
  if (connected) {
    paletteCommands.push(
      { id: "new-conversation", label: "Nueva conversación", shortcut: shortcutLabel("new-conversation"), run: newConversation },
      { id: "new-project", label: "Crear nuevo proyecto", run: () => void openFolder() },
      { id: "new-chat", label: "Nuevo chat sin proyecto", run: () => void newChat() },
      {
        id: "scheduled",
        label: "Tareas programadas",
        run: () => {
          setSettings(false);
          setChoosing(false);
          setScheduledOpen(true);
        },
      },
    );
  }
  paletteCommands.push(
    {
      id: "toggle-sidebar",
      label: "Mostrar u ocultar la barra lateral",
      shortcut: shortcutLabel("toggle-sidebar"),
      run: () => setSidebarOpen((open) => !open),
    },
    { id: "mini", label: "Abrir o cerrar el mini chat", run: () => void miniToggle() },
    { id: "settings", label: "Ajustes", shortcut: shortcutLabel("settings"), run: () => setSettings(true) },
    { id: "shortcuts", label: "Atajos de teclado", shortcut: shortcutLabel("shortcuts"), run: () => setSettings("atajos") },
    { id: "commands-settings", label: "Gestionar comandos", run: () => setSettings("comandos") },
    { id: "mcp-settings", label: "Gestionar servidores MCP", run: () => setSettings("mcp") },
    { id: "actions-settings", label: "Configurar acciones del proyecto", run: () => setSettings("proyectos") },
    { id: "usage", label: "Ver el uso de las CLIs", run: () => setSettings("uso") },
  );
  if (inbox.length > 0) {
    paletteCommands.push({
      id: "next",
      label: "Ir a lo siguiente que te necesita",
      shortcut: shortcutLabel("next-attention"),
      run: () => jump.current(),
    });
  }
  if (current) {
    const firstRoot = current.conversacion.raices[0]?.ruta;
    if (firstRoot) {
      paletteCommands.push({
        id: "open-folder-explorer",
        label: "Abrir la carpeta en el Explorador",
        run: () => {
          showCanvas();
          void openInExplorer(firstRoot).catch((err) => {
            toast({ tone: "error", title: String(err) });
          });
        },
      });
      for (const editor of editors) {
        paletteCommands.push({
          id: `open-folder-${editor.id}`,
          label: `Abrir la carpeta en ${editor.nombre}`,
          run: () => {
            showCanvas();
            void openInEditor(editor.id, firstRoot).catch((err) => {
              toast({ tone: "error", title: String(err) });
            });
          },
        });
      }
    }
    if (connected) {
      paletteCommands.push(
        {
          id: "terminal",
          label: "Abrir terminal",
          shortcut: shortcutLabel("terminal"),
          run: () => {
            showCanvas();
            void openTerminal();
          },
        },
        { id: "tui", label: "Abrir en la terminal de la CLI", run: requestTui },
      );
      for (const { accion, running } of projectActions) {
        paletteCommands.push({
          id: `action-${accion.id}`,
          label: running ? `Detener: ${accion.nombre}` : `Ejecutar: ${accion.nombre}`,
          run: () => {
            showCanvas();
            if (running) stopAction(running);
            else void runAction(accion);
          },
        });
      }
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
        id: "walkthrough",
        label: "Ver el recorrido de los cambios",
        run: () => {
          showCanvas();
          openPanel("walkthrough");
        },
      },
      {
        id: "anthill",
        label: "Abrir Anthill",
        run: () => {
          showCanvas();
          openPanel("anthill");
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
        id: "knowledge",
        label: "Ver notas y planes del proyecto",
        run: () => {
          showCanvas();
          openPanel("knowledge");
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
      {
        id: "git",
        label: "Abrir Git",
        run: () => {
          showCanvas();
          openPanel("git");
        },
      },
      {
        id: "github",
        label: "Ver issues y pull requests",
        run: () => {
          showCanvas();
          openPanel("github");
        },
      },
    );
    if (connected) {
      const id = current.conversacion.id;
      // Un worker no lanza multi-runs. Desde aquí, el texto es el borrador del compositor.
      if (current.conversacion.tarea === null && current.conversacion.hormiga === null) {
        paletteCommands.push({
          id: "multirun",
          label: "Ejecutar en varios agentes",
          run: () => {
            showCanvas();
            openMultiRun(loadDraft(id), null);
          },
        });
      }
      paletteCommands.push({
        id: "export",
        label: "Exportar la conversación como Markdown",
        run: () => void exportConversation(id),
      });
      if (worktreeHome) {
        const home = worktreeHome.id;
        paletteCommands.push({
          id: "new-worktree",
          label: "Nuevo worktree en este proyecto",
          run: () => {
            showCanvas();
            setWorktreeFor(home);
          },
        });
      }
    }
  }
  if (state.conversations.some((info) => info.conversacion.sin_ver)) {
    paletteCommands.push({ id: "mark-seen", label: "Marcar todo como visto", run: markAllSeen });
  }

  const sidebar = (width: number) => (
    <Sidebar
      width={width}
    state={state}
    canGenerateTitle={state.auxiliar !== null}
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
    onOpenScheduled={() => {
      setSettings(false);
      setChoosing(false);
      setScheduledOpen(true);
    }}
    onNewIn={(espacio) => void startIn(espacio.carpeta_identidad)}
    onNewWorktree={(espacio) => setWorktreeFor(espacio.id)}
    onIntegrateWorktree={(espacio) => setIntegrateFor(espacio.id)}
    onSelect={select}
    openGroup={openGroup}
    onOpenGroup={showGroup}
    onForgetClose={() => void run({ type: "set_close_behavior", behavior: null })}
    onSettings={() => setSettings(true)}
    onNewProject={() => void openFolder()}
    onNewChat={() => void newChat()}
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
    onExport={(conversation) => void exportConversation(conversation)}
    editingConversation={editingTitle}
    onEditingConversationChange={setEditingTitle}
    />
  );

  /** El lienzo está dividido: cada división lleva su tarjeta. */
  const canvasSplit = current !== undefined && !choosing && layout.type === "split";
  /** Hay conversación a la vista: la franja enseña su miga y sus acciones. */
  const viewing = current !== undefined && !choosing;
  const crumbs =
    viewing && current
      ? { project: espacioName(current, state.espacios), title: current.conversacion.titulo }
      : null;
  const actionItems: MenuItem[] = [
    ...projectActions.map(({ accion, running }): MenuItem =>
      running
        ? {
            kind: "action",
            label: `Detener ${accion.nombre}`,
            testId: "action-stop",
            icon: <IconStop />,
            onAction: () => stopAction(running),
          }
        : {
            kind: "action",
            label: accion.nombre,
            testId: "action-run",
            icon: <IconBolt />,
            onAction: () => void runAction(accion),
          },
    ),
    { kind: "separator" },
    {
      kind: "action",
      label: "Configurar acciones…",
      testId: "actions-configure",
      onAction: () => setSettings("proyectos"),
    },
  ];
  const toolbarActions = viewing ? (
    <>
      {projectActions.length > 0 && (
        <>
          <IconButton
            ref={actionsTrigger}
            data-testid="actions-button"
            disabled={!connected}
            label="Acciones del proyecto"
            aria-haspopup="menu"
            aria-expanded={actionsOpen}
            onClick={() => setActionsOpen((open) => !open)}
          >
            <IconBolt />
          </IconButton>
          {actionsOpen && (
            <Menu
              label="Acciones del proyecto"
              anchorRef={actionsTrigger}
              align="end"
              onClose={() => setActionsOpen(false)}
              items={actionItems}
            />
          )}
        </>
      )}
      {current && current.conversacion.raices[0]?.ruta && (
        <>
          <IconButton
            ref={openInTrigger}
            data-testid="open-in"
            label="Abrir en…"
            aria-haspopup="menu"
            aria-expanded={openInOpen}
            onClick={() => setOpenInOpen((open) => !open)}
          >
            <IconOpenInNew />
          </IconButton>
          {openInOpen && (
            <Menu
              label="Abrir en…"
              anchorRef={openInTrigger}
              align="end"
              onClose={() => setOpenInOpen(false)}
              items={openInMenuItems(current.conversacion.raices[0].ruta, editors, toast)}
            />
          )}
        </>
      )}
      <IconButton
        data-testid="open-tui"
        disabled={!connected}
        label="Abrir en la terminal de la CLI"
        onClick={() => requestTui()}
      >
        <IconOpenInNew />
      </IconButton>
      <IconButton
        data-testid="open-terminal"
        disabled={!connected}
        label="Terminal"
        shortcut={shortcutLabel("terminal")}
        onClick={() => void openTerminal()}
      >
        <IconTerminal />
      </IconButton>
      <IconButton
        data-testid="open-diff"
        label="Cambios"
        onClick={() => openPanel("diff")}
      >
        <IconDiff />
      </IconButton>
      <IconButton
        data-testid="open-walkthrough"
        label="Recorrido"
        onClick={() => openPanel("walkthrough")}
      >
        <IconRoute />
      </IconButton>
      <IconButton
        data-testid="open-anthill"
        label="Anthill"
        onClick={() => openPanel("anthill")}
      >
        <IconAnthill />
      </IconButton>
      {current.conversacion.raices.some((raiz) => raiz.es_git) && (
        <IconButton
          data-testid="open-git"
          label="Git"
          onClick={() => openPanel("git")}
        >
          <IconCommit />
        </IconButton>
      )}
      <IconButton
        data-testid="open-files"
        label="Archivos"
        onClick={() => openPanel("files")}
      >
        <IconFile />
      </IconButton>
      <IconButton
        data-testid="open-knowledge"
        label="Notas y planes del proyecto"
        onClick={() => openPanel("knowledge")}
      >
        <IconNotes />
      </IconButton>
      <IconButton
        data-testid="open-browser"
        label="Navegador"
        onClick={() => changeLayout(openBeside(layout, { id: newId("web"), kind: "browser" }))}
      >
        <IconLanguage />
      </IconButton>
      <IconButton
        data-testid="open-github"
        label="GitHub"
        onClick={() => openPanel("github")}
      >
        <IconCode />
      </IconButton>
    </>
  ) : null;

  return (
    <div className="flex h-full flex-col bg-shell">
      <Toolbar
        sidebarOpen={sidebarOpen}
        sidebarWidth={shownSidebar}
        crumbs={crumbs}
        actions={toolbarActions}
        canBack={previous !== null}
        canForward={following !== null}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onSearch={() => setSearchMode("conversations")}
        onNew={newConversation}
        onBack={() => navigate.current(-1)}
        onForward={() => navigate.current(1)}
      />
      <div className="relative flex min-h-0 flex-1">
        {sidebarOpen && (
          <>
            {sidebar(shownSidebar)}
            <Sash
              orientation="vertical"
              label="Ancho de la barra lateral"
              testId="sidebar-resize"
              value={shownSidebar}
              min={SIDEBAR_MIN}
              max={SIDEBAR_MAX}
              valueText={`${Math.round(shownSidebar)} px`}
              onDrag={(event) => setSidebarWidth(event.clientX)}
              onStep={(direction, large) => setSidebarWidth(sidebarWidth + direction * SIDEBAR_STEP * (large ? 4 : 1))}
              onEdge={(edge) => setSidebarWidth(edge === "min" ? SIDEBAR_MIN : SIDEBAR_MAX)}
              onReset={() => setSidebarWidth(SIDEBAR_DEFAULT)}
            />
          </>
        )}
        {!sidebarOpen && (
          <div
            aria-hidden
            data-testid="sidebar-peek-edge"
            className="absolute inset-y-0 left-0 z-40 w-2"
            onPointerEnter={startPeek}
            onPointerLeave={cancelPeek}
          />
        )}
        {!sidebarOpen && peek !== "off" && (
          <div
            className="sidebar-peek absolute inset-y-0 left-0 z-50 flex bg-sidebar"
            data-leaving={peek === "leaving" || undefined}
            data-testid="sidebar-peek"
            onPointerEnter={() => setPeek("in")}
            onPointerLeave={endPeek}
            onKeyDown={(event) => {
              if (event.key === "Escape") endPeek();
            }}
          >
            {sidebar(shownWidth(sidebarWidth, viewport))}
          </div>
        )}

        {/* El contenido es una tarjeta insertada en el lienzo: radio 12, 8 px a la derecha y abajo, y a la
            izquierda pegada al divisor o, con la barra plegada, a 8 px del borde (inventory.md, 1). Con el
            lienzo dividido, cada división es su propia tarjeta y esta solo las reúne. */}
        <main
          data-split={canvasSplit || undefined}
          className={`content-card relative mr-2 mb-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl ${
            canvasSplit ? "bg-transparent" : "bg-background"
          } ${sidebarOpen ? "ml-0" : "ml-2"}`}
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
            <Button data-testid="replace-core" onClick={() => void replaceAndStart()}>
              Reiniciar el núcleo
            </Button>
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
            <Button data-testid="restart-core" onClick={() => void start()}>
              Arrancar el núcleo
            </Button>
          </div>
        )}
        {commandError && (
          <div role="alert" className="m-4 mb-0 flex items-center gap-3 text-base text-error">
            <p data-testid="command-error">{commandError.text}</p>
            {commandError.action && (
              <Button
                data-testid="command-error-action"
                onClick={() => commandError.action && onAction(commandError.action)}
              >
                {ACTION_LABEL[commandError.action]}
              </Button>
            )}
          </div>
        )}

        {scheduledOpen ? (
          <ScheduledTasks
            tareas={state.scheduled}
            projects={projects}
            providers={state.providers}
            onOpenConversation={(id) => {
              setScheduledOpen(false);
              select(id);
            }}
            onBack={() => setScheduledOpen(false)}
          />
        ) : group && !choosing ? (
          <MultiRunView
            key={group.id}
            group={group}
            summaries={summaries}
            providers={state.providers}
            onOpen={select}
            onKeep={(conversation) => void keepLane(group.id, conversation)}
            onDiscard={() => void discardGroup(group.id)}
            onFuse={fuseMultiRun}
          />
        ) : current && !choosing ? (
          <Canvas
            scope={espacioId ?? undefined}
            layout={layout}
            onChange={changeLayout}
            onClose={closeTerminalOf}
            title={(panel) => panelTitle(panel, state.terminals, current.conversacion.titulo)}
            render={(panel) => {
              if (panel.kind === "terminal") {
                const info = state.terminals.find((terminal) => terminal.id === panel.terminal);
                return (
                  <TerminalPanel
                    id={panel.terminal}
                    info={info}
                    onReopen={() => {
                      changeLayout(closePanel(layout, panel.id));
                      void openTerminal();
                    }}
                    onOpenUrl={openBrowserAt}
                    autoOpen={opensUrl(info)}
                  />
                );
              }
              if (panel.kind === "browser") {
                return (
                  <BrowserPanel
                    key={panel.id}
                    panel={panel}
                    conversation={current.conversacion.id}
                    espacio={current.conversacion.espacio}
                    onUrl={(url) => changeLayout(updatePanel(layout, panel.id, { url }))}
                  />
                );
              }
              if (panel.kind === "diff") return <DiffPanel conversation={current} />;
              if (panel.kind === "walkthrough") return <WalkthroughPanel conversation={current} />;
              if (panel.kind === "anthill") {
                return (
                  <AnthillPanel
                    conversation={current}
                    hormigueros={state.hormigueros}
                    tableros={state.tableros}
                    threads={state.threads}
                    onOpen={select}
                    dispatch={dispatch}
                  />
                );
              }
              if (panel.kind === "git") {
                return (
                  <GitPanel
                    conversation={current}
                    canGenerate={state.auxiliar !== null}
                  />
                );
              }
              if (panel.kind === "github") {
                return <GithubPanel conversation={current} />;
              }
              if (panel.kind === "files") {
                return (
                  <FilesPanel
                    conversation={current}
                    request={fileRequest}
                    onHandled={() => setFileRequest(null)}
                    editors={editors}
                  />
                );
              }
              if (panel.kind === "knowledge") {
                const espacio = current.conversacion.espacio;
                return (
                  <KnowledgePanel
                    key={espacio}
                    espacio={espacio}
                    conversation={current.conversacion.id}
                    rev={state.knowledgeRev[espacio] ?? 0}
                    agentName={(id) => state.providers.find((provider) => provider.id === id)?.nombre ?? id}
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
                  onOpenTui={requestTui}
                  onCloseTerminal={closeTui}
                  onMode={changeMode}
                  onAddRoot={() => void addRoot()}
                  onOpenFile={openFile}
                  onReview={() => openPanel("diff")}
                  onOpenAnthill={() => openPanel("anthill")}
                  projects={projects}
                  onNewIn={(folder) => void startIn(folder)}
                  onOpenFolder={() => void openFolder()}
                  onMultiRun={(text) => new Promise((resolve) => openMultiRun(text, resolve))}
                  onEditConversationTitle={(conversation) => {
                    setEditingTitle(conversation);
                    setSidebarOpen(true);
                  }}
                  onShell={runInShell}
                />
              );
              return (
                <>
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
            onChat={() => void newChat()}
            onCancel={current || group || scheduledOpen ? () => setChoosing(false) : undefined}
          />
        )}
        </main>
      </div>

      {confirmTui && selectedId && (
        <Dialog
          testId="tui-dialog"
          title="Esta conversación tiene un turno en curso"
          description="Dos procesos sobre la misma sesión se pisarían. Para abrir su terminal, hay que detener el turno."
          onClose={() => {
            setConfirmTui(false);
            openTuiWhenIdle.current = null;
          }}
          footer={
            <>
              <Button
                size="md"
                data-autofocus=""
                data-testid="tui-keep"
                onClick={() => {
                  setConfirmTui(false);
                  openTuiWhenIdle.current = null;
                }}
              >
                Seguir con el turno
              </Button>
              <Button
                size="md"
                variant="primary"
                data-testid="tui-stop"
                onClick={() => {
                  setConfirmTui(false);
                  const pending = openTuiWhenIdle.current;
                  openTuiWhenIdle.current = {
                    conversation: selectedId,
                    initialCommand:
                      pending?.conversation === selectedId ? pending.initialCommand : undefined,
                  };
                  void run({ type: "cancel_turn", conversation: selectedId });
                }}
              >
                Detener y abrir
              </Button>
            </>
          }
        />
      )}

      {worktreeProject && (
        <NewWorktreeDialog
          project={worktreeProject}
          setup={worktreeProject.espacio.preparacion}
          onCreated={(conversation) => {
            setWorktreeFor(null);
            select(conversation);
          }}
          onClose={() => setWorktreeFor(null)}
        />
      )}

      {integrateWorktree && (
        <IntegrateDialog
          worktree={integrateWorktree}
          onDone={() => setIntegrateFor(null)}
          onClose={() => setIntegrateFor(null)}
        />
      )}

      {multiRun && current && (
        <MultiRunDialog
          conversation={current}
          providers={state.providers}
          initialText={multiRunFrom.current.text}
          onLaunched={(grupo) => {
            closeMultiRun(true);
            const first = grupo.carriles[0];
            if (first) select(first.conversacion);
          }}
          onClose={() => closeMultiRun(false)}
        />
      )}

      {selectedId && (
        <PermissionDialog
          pending={pendingPermission}
          onCancel={() => setPendingPermission(null)}
          onConfirm={(pending) => {
            setPendingPermission(null);
            void run({
              type: "set_mode",
              conversation: selectedId,
              mode: pending.mode,
              confirmed: true,
              preset: pending.preset,
              session_agent: pending.agent,
            });
          }}
        />
      )}

      {closing && (
        <Dialog
          testId="close-dialog"
          title="Hay trabajo en curso"
          description="Puede seguir en segundo plano aunque cierres la ventana. Al volver a abrirla, lo encontrarás aquí."
          onClose={() => setClosing(false)}
          footer={
            <>
              <Button size="md" variant="ghost" onClick={() => setClosing(false)}>
                Cancelar
              </Button>
              <Button size="md" data-testid="close-stop" onClick={() => void chooseClose("stop_all")}>
                Detener todo
              </Button>
              <Button
                size="md"
                variant="primary"
                data-autofocus=""
                data-testid="close-keep"
                onClick={() => void chooseClose("keep_running")}
              >
                Seguir en segundo plano
              </Button>
            </>
          }
        >
          <label className="flex items-center justify-between gap-3 text-base text-secondary-foreground">
            Recordar mi elección
            <Switch data-testid="remember" checked={remember} onChange={setRemember} />
          </label>
        </Dialog>
      )}
      {settings && (
        <Settings
          key={settings}
          section={settings}
          versions={state.connection.status === "connected" ? state.connection.versions : undefined}
          grants={state.grants}
          providers={state.providers}
          argumentosProveedor={state.providerArgs}
          distros={state.distrosWsl}
          auxiliar={state.auxiliar}
          assist={state.assist}
          fallback={state.fallback}
          avisos={state.avisos}
          knowledgeTool={state.knowledgeTool}
          roles={state.roles}
          orchestratorInstructions={state.orchestratorInstructions}
          savedTexts={state.savedTexts}
          servidoresMcp={state.mcpServers}
          espacios={state.espacios}
          currentProject={espacioId ?? null}
          disabled={!connected}
          run={(command) => void run(command)}
          save={run}
          onClose={() => setSettings(false)}
        />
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
          initialMode={searchMode}
          onClose={() => setSearchMode(null)}
        />
      )}
    </div>
  );
}
