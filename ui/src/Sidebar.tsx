import { useEffect, useRef, useState } from "react";
import { hasLiveWorkers, workerOf, workerTitle } from "./anthill";
import { type Attention, attentionOf, dotClass, type InboxItem, rollup } from "./attention";
import type { CarpetaConversaciones } from "./generated/CarpetaConversaciones";
import type { CommandResult } from "./generated/CommandResult";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import {
  IconAnthill,
  IconArchive,
  IconBranch,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconDownload,
  IconEdit,
  IconFilter,
  IconFolder,
  IconFolderOpen,
  IconFolderPlus,
  IconForkRight,
  IconGroup,
  IconMarkRead,
  IconMarkUnread,
  IconMore,
  IconPin,
  IconPinOff,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconSchedule,
  IconSettings,
  IconSplit,
  IconTarget,
  IconTrash,
} from "./icons";
import { send } from "./core";
import { goalLabel, goalTone } from "./goals";
import { GOAL_TONE_CLASS } from "./GoalStrip";
import { Inbox } from "./Inbox";
import { chatsOf } from "./projects";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { useToast } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";
import {
  applyFilters,
  ATTENTION_LABEL,
  buildProjectTree,
  espacioName,
  foldersOf,
  groupByProject,
  groupByStatus,
  hasGit,
  inWorkOf,
  type ListEntry,
  loadView,
  type ProjectGroup,
  saveView,
  type SidebarView,
  sortConversations,
  visibleOfEspacio,
  withMultiRuns,
} from "./sidebarView";
import { laneSummary } from "./multirun";
import type { State } from "./store";
import { taskOfConversation, workerName } from "./tasks";
import { ScrollArea } from "./ui/ScrollArea";
import { age, exact } from "./when";
import { shortcutLabel } from "./shortcuts";

const COLLAPSED_KEY = "af.sidebar.proyectosPlegados";
/** Los proyectos plegados uno a uno (se recuerda). */
const CLOSED_PROJECTS_KEY = "af.sidebar.proyectosCerrados";
/** Conversaciones de un proyecto antes de «Ver todas» (screenshots/01-inicio.png). */
const PROJECT_LIMIT = 6;
/** La sección «Chats» plegada (se recuerda). */
const CHATS_COLLAPSED_KEY = "af.sidebar.chatsPlegados";
/** Chats antes de «Mostrar más». */
const CHATS_LIMIT = 5;
/** La sección «En curso» plegada (se recuerda). */
const IN_WORK_COLLAPSED_KEY = "af.sidebar.enCursoPlegado";
/** Las carpetas plegadas una a una (se recuerda). */
const CLOSED_FOLDERS_KEY = "af.sidebar.carpetasPlegadas";

function loadClosed(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(CLOSED_PROJECTS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function loadClosedFolders(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(CLOSED_FOLDERS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** La hora para las antigüedades: se pone al día cada minuto. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const ROW_BUTTON =
  "flex size-6 items-center justify-center rounded-md text-secondary-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-secondary-foreground";

/** El título de una conversación, para cambiarlo en su sitio: Intro lo guarda y Escape lo deja como estaba. */
function RenameField({
  title,
  className,
  onCommit,
  onCancel,
}: {
  title: string;
  className: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(title);
  /** Intro y Escape ya decidieron: el `blur` que sigue a quitar el campo no cuenta. */
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = draft.trim();
    if (save && next !== "" && next !== title) onCommit(next);
    else onCancel();
  };
  return (
    <div className={`flex w-full items-center py-1 pr-2 ${className}`}>
      <input
        // biome-ignore lint: el foco entra al empezar a renombrar, que es lo que se pidió.
        autoFocus
        data-testid="conversation-rename"
        aria-label="Título de la conversación"
        value={draft}
        maxLength={200}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            finish(true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finish(false);
          }
        }}
        className="min-w-0 flex-1 rounded-lg border border-card-border bg-background px-2 py-0.5 text-base outline-none focus-visible:border-primary"
      />
    </div>
  );
}

function ConversationButton({
  info,
  now,
  current,
  waiting,
  attention,
  worker,
  review,
  lane,
  projectLabel,
  anthillTitle,
  retired,
  swarm,
  onMarkDone,
  editing,
  menuOpen,
  onSelect,
  onArchive,
  onPin,
  onMenu,
  onRename,
  onCancelRename,
}: {
  info: ConversationInfo;
  /** La hora de referencia para su antigüedad. */
  now: number;
  current: boolean;
  waiting: boolean;
  attention: Attention;
  /** El nombre de su CLI, si es el hilo de un worker. */
  worker?: string;
  /** Si esta conversación es una revisión de otra. */
  review?: boolean;
  /** Su nombre en la fila, si es el hilo de un worker de un hormiguero: «Anthill · parser». */
  anthillTitle?: string;
  /** Es el hilo de un worker retirado de su hormiguero: va atenuado. */
  retired?: boolean;
  /** Es un coordinador con workers vivos: lleva el icono de Anthill. */
  swarm?: boolean;
  /** Su CLI y su modelo, si es un carril de un multi-run: va bajo la fila del grupo y en lugar del título. */
  lane?: string;
  /**
   * Solo fuera de un proyecto (agrupada por estado o sin agrupar): sin sangría y, si es
   * texto, con el nombre del proyecto debajo.
   */
  projectLabel?: string | null;
  /** Marca la conversación como hecha. */
  onMarkDone?: () => void;
  /** Su título se está cambiando. */
  editing: boolean;
  /** Su menú de opciones está abierto: los botones no se esconden. */
  menuOpen: boolean;
  onSelect: () => void;
  /** Archiva, o restaura si ya está archivada. */
  onArchive: () => void;
  onPin: () => void;
  onMenu: (button: HTMLElement) => void;
  onRename: (title: string) => void;
  onCancelRename: () => void;
}) {
  // El amarillo de aviso, solo para lo que requiere atención.
  const dot = dotClass(attention);
  // Bajo su proyecto, 30 px de sangría (inventory.md, 4); un worker o un carril, un nivel más; sin agrupar,
  // ninguna, y un carril, el nivel de bajo su grupo.
  const indent =
    worker || review || (lane !== undefined && projectLabel === undefined)
      ? "pl-[42px]"
      : lane !== undefined
        ? "pl-[14px]"
        : projectLabel === undefined
          ? "pl-[30px]"
          : "pl-2";
  const conversation = info.conversacion;
  // Con un turno en curso o una petición sin responder no se archiva ni se elimina.
  const busy = attention === "working" || attention === "blocked";
  if (editing) {
    return (
      <RenameField title={conversation.titulo} className={indent} onCommit={onRename} onCancel={onCancelRename} />
    );
  }
  // Las acciones de una fila aparecen al pasar el ratón o al enfocarla con el teclado.
  const shown = menuOpen
    ? "opacity-100"
    : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100";
  return (
    <div
      className="group/row relative"
      data-testid={lane === undefined ? "conversation-row" : "multirun-lane-row"}
      data-pinned={conversation.fijada}
      data-archived={conversation.archivada}
    >
      <button
        type="button"
        data-testid="conversation"
        data-turn={info.turn.state}
        data-waiting={waiting}
        data-attention={attention}
        data-worker={worker !== undefined}
        data-retired={retired || undefined}
        title={
          review
            ? `Revisión · ${ATTENTION_LABEL[attention]}`
            : worker
              ? `Worker · ${worker} · ${ATTENTION_LABEL[attention]}`
              : ATTENTION_LABEL[attention]
        }
        aria-current={current}
        onClick={onSelect}
        className={`sidebar-row flex w-full flex-col justify-center rounded-lg pr-2 text-left text-base text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground group-hover/row:bg-sidebar-muted group-hover/row:text-foreground ${
          onMarkDone
            ? "group-hover/row:pr-[116px] group-focus-within/row:pr-[116px]"
            : "group-hover/row:pr-[88px] group-focus-within/row:pr-[88px]"
        } aria-[current=true]:bg-onyx-selected aria-[current=true]:text-foreground aria-[current=true]:shadow-row-selected ${
          retired ? "opacity-60" : ""
        } ${
          projectLabel ? "min-h-8 py-1" : "h-8"
        } ${menuOpen ? (onMarkDone ? "pr-[116px]" : "pr-[88px]") : ""} ${indent}`}
      >
        <span className="flex w-full items-center gap-2">
          {worker && <span className="sr-only">Worker de {worker}: </span>}
          {review && <span className="sr-only">Revisión: </span>}
          {conversation.fijada && (
            <span data-testid="pinned-mark" role="img" aria-label="Fijada" className="shrink-0 text-muted-foreground">
              <IconPin size={14} />
            </span>
          )}
          {conversation.objetivo && (
            <span
              data-testid="goal-mark"
              data-state={conversation.objetivo.estado}
              role="img"
              aria-label={`Objetivo: ${goalLabel(conversation.objetivo)}`}
              className={`shrink-0 ${GOAL_TONE_CLASS[goalTone(conversation.objetivo)]}`}
            >
              <IconTarget size={14} />
            </span>
          )}
          {swarm && (
            <span
              data-testid="anthill-mark"
              role="img"
              aria-label="Con workers de Anthill"
              className="shrink-0 text-muted-foreground"
            >
              <IconAnthill size={14} />
            </span>
          )}
          {conversation.bifurcada_de && (
            <span data-testid="fork-mark" role="img" aria-label="Bifurcada" className="shrink-0 text-muted-foreground">
              <IconForkRight size={14} />
            </span>
          )}
          {lane === undefined ? (
            <span className="min-w-0 flex-1 truncate">
              {review
                ? `Revisión · ${conversation.titulo.replace(/^Revisión:\s*/, "")}`
                : (anthillTitle ?? conversation.titulo)}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate">
              {/* El título es el del grupo, que va encima: se ve la CLI, y el lector de pantalla oye los dos. */}
              <span className="sr-only">{conversation.titulo}: </span>
              {lane}
            </span>
          )}
          {dot && (
            <span
              aria-hidden
              className={`size-2 shrink-0 rounded-full group-hover/row:invisible group-focus-within/row:invisible ${dot}`}
            />
          )}
          {/* La antigüedad cede su sitio a las acciones al pasar el ratón (12/16 al 60 %, inventory.md, 4). */}
          <span
            data-testid="conversation-age"
            title={exact(info.updated_at_ms)}
            className={`shrink-0 text-sm tabular-nums opacity-60 group-hover/row:invisible group-focus-within/row:invisible ${
              menuOpen ? "invisible" : ""
            }`}
          >
            {age(info.updated_at_ms, now)}
          </span>
        </span>
        {projectLabel && <span className="truncate text-xs text-muted-foreground">{projectLabel}</span>}
      </button>
      <span className={`absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 ${shown}`}>
        {onMarkDone && (
          <IconButton
            size={24}
            label="Marcar como hecha"
            data-testid="mark-done"
            onClick={(e) => {
              e.stopPropagation();
              onMarkDone();
            }}
          >
            <IconCheck />
          </IconButton>
        )}
        {conversation.archivada ? (
          <Tooltip content="Restaurar">
            <button
              type="button"
              data-testid="conversation-restore"
              aria-label="Restaurar"
              onClick={onArchive}
              className={ROW_BUTTON}
            >
              <IconRestore />
            </button>
          </Tooltip>
        ) : (
          worker === undefined && !review && (
            <>
              {/* Con un turno en curso no se archiva, y el tooltip dice por qué: por eso no lleva `disabled`, que
                  no deja ver el tooltip, sino `aria-disabled`. */}
              <Tooltip content={busy ? "Espera a que termine o detén el turno para archivar" : "Archivar"}>
                <button
                  type="button"
                  data-testid="conversation-archive"
                  aria-label="Archivar"
                  aria-disabled={busy || undefined}
                  onClick={() => {
                    if (!busy) onArchive();
                  }}
                  className={`${ROW_BUTTON} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
                >
                  <IconArchive />
                </button>
              </Tooltip>
              <Tooltip content={conversation.fijada ? "Desfijar" : "Fijar"}>
                <button
                  type="button"
                  data-testid="conversation-pin"
                  aria-label={conversation.fijada ? "Desfijar" : "Fijar"}
                  aria-pressed={conversation.fijada}
                  onClick={onPin}
                  className={ROW_BUTTON}
                >
                  {conversation.fijada ? <IconPinOff /> : <IconPin />}
                </button>
              </Tooltip>
            </>
          )
        )}
        <Tooltip content="Opciones">
          <button
            type="button"
            data-testid="conversation-options"
            aria-label="Opciones"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(event) => onMenu(event.currentTarget)}
            className={ROW_BUTTON}
          >
            <IconMore />
          </button>
        </Tooltip>
      </span>
    </div>
  );
}

/** La fila de un multi-run: abre su vista de comparación y despliega sus carriles debajo. */
function MultiRunRow({
  group,
  attention,
  current,
  expanded,
  flat,
  onOpen,
  onToggle,
}: {
  group: GrupoParalelo;
  /** Lo peor de sus carriles. */
  attention: Attention;
  /** Su vista de comparación es la que se ve. */
  current: boolean;
  expanded: boolean;
  /** Fuera de un proyecto: sin sangría. */
  flat: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const dot = dotClass(attention);
  const count = group.carriles.length;
  return (
    <div className="group/row relative" data-testid="multirun-row" data-group={group.id}>
      <button
        type="button"
        data-testid="multirun-open"
        data-attention={attention}
        title={`Multi-run · ${ATTENTION_LABEL[attention]}`}
        aria-current={current}
        onClick={onOpen}
        className={`sidebar-row flex h-8 w-full items-center gap-2 rounded-lg pr-9 text-left text-base text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground aria-[current=true]:bg-onyx-selected aria-[current=true]:text-foreground aria-[current=true]:shadow-row-selected ${
          flat ? "pl-2" : "pl-[30px]"
        }`}
      >
        <IconGroup className="shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{group.titulo}</span>
        <span className="shrink-0 text-sm tabular-nums opacity-60">{count} agentes</span>
        {dot && <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />}
      </button>
      <span className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">
        <Tooltip content={expanded ? "Plegar los carriles" : "Desplegar los carriles"}>
          <button
            type="button"
            data-testid="multirun-toggle"
            aria-label={expanded ? "Plegar los carriles" : "Desplegar los carriles"}
            aria-expanded={expanded}
            onClick={onToggle}
            className={ROW_BUTTON}
          >
            <IconChevronDown className="chevron" style={{ transform: expanded ? undefined : "rotate(-90deg)" }} />
          </button>
        </Tooltip>
      </span>
    </div>
  );
}

/** Lo que responde el núcleo al quitar un worktree con cambios sin confirmar (OC-36). */
const WORKTREE_DIRTY = "Este worktree tiene cambios sin confirmar.";

/** Copia texto al portapapeles; sin permiso, no pasa nada. */
function copyText(text: string) {
  try {
    void navigator.clipboard?.writeText(text).catch(() => {});
  } catch {
    /* sin portapapeles: no se copia */
  }
}

export function Sidebar({
  width,
  state,
  inbox,
  onAllow,
  onDeny,
  onDismiss,
  onNew,
  onOpenScheduled,
  onNewIn,
  onNewWorktree,
  onIntegrateWorktree,
  onSelect,
  openGroup,
  onOpenGroup,
  onForgetClose,
  onSettings,
  onNewProject,
  onNewChat,
  onMarkAllSeen,
  onRename,
  onPin,
  onArchive,
  onMarkUnseen,
  onMarkSeen,
  onDelete,
  onSplit,
  onExport,
  canGenerateTitle,
  editingConversation,
  onEditingConversationChange,
}: {
  /** Ancho en px: el que se arrastró, dentro de lo que cabe. */
  width: number;
  state: State;
  /** Hay modelo auxiliar: el menú de la conversación ofrece «Generar título». */
  canGenerateTitle: boolean;
  /** La conversación cuyo título se está editando, si lo gobierna quien abre la barra. */
  editingConversation?: string | null;
  /** Avisa del cambio de edición del título, si lo gobierna quien abre la barra. */
  onEditingConversationChange?: (conversation: string | null) => void;
  inbox: InboxItem[];
  onAllow: (approval: string) => void;
  onDeny: (approval: string) => void;
  onDismiss: (conversation: string) => void;
  onNew: () => void;
  onOpenScheduled: () => void;
  /** Empieza una conversación en ese proyecto. */
  onNewIn: (espacio: Espacio) => void;
  /** Abre el diálogo «Nuevo worktree» de ese proyecto. */
  onNewWorktree: (espacio: Espacio) => void;
  /** Abre el diálogo «Integrar en el proyecto» de ese worktree. */
  onIntegrateWorktree: (espacio: Espacio) => void;
  onSelect: (id: string) => void;
  /** El multi-run cuya vista de comparación se ve, o `null`. */
  openGroup: string | null;
  /** Abre la vista de comparación de un multi-run. */
  onOpenGroup: (grupo: string) => void;
  onForgetClose: () => void;
  onSettings: () => void;
  /** Elige una carpeta y empieza una conversación en ella. */
  onNewProject: () => void;
  /** Empieza un chat: una conversación sin proyecto. */
  onNewChat: () => void;
  /** Marca como vistas todas las conversaciones con novedades. */
  onMarkAllSeen: () => void;
  onRename: (conversation: string, title: string) => void;
  onPin: (conversation: string, pinned: boolean) => void;
  onArchive: (conversation: string, archived: boolean) => void;
  onMarkUnseen: (conversation: string) => void;
  onMarkSeen: (conversation: string) => void;
  /** Elimina la conversación. Aquí ya se confirmó. */
  onDelete: (conversation: string) => void;
  /** Muestra la conversación en una división. Sin esto, el menú no ofrece dividir. */
  onSplit?: (conversation: string, direction: "right" | "down") => void;
  /** Guarda la conversación como archivo Markdown. */
  onExport: (conversation: string) => void;
}) {
  const connected = state.connection.status === "connected";
  const now = useNow();
  const toast = useToast();

  // Proyectos plegados uno a uno (se recuerda) y los que enseñan todas sus conversaciones (no se recuerda).
  const [closedProjects, setClosedProjects] = useState<Set<string>>(loadClosed);
  const toggleProject = (id: string) => {
    const next = new Set(closedProjects);
    if (!next.delete(id)) next.add(id);
    setClosedProjects(next);
    try {
      localStorage.setItem(CLOSED_PROJECTS_KEY, JSON.stringify([...next]));
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  };
  const [showAll, setShowAll] = useState<Set<string>>(() => new Set());
  // Carpetas plegadas una a una (se recuerda).
  const [closedFolders, setClosedFolders] = useState<Set<string>>(loadClosedFolders);
  const toggleFolder = (id: string) => {
    const next = new Set(closedFolders);
    if (!next.delete(id)) next.add(id);
    setClosedFolders(next);
    try {
      localStorage.setItem(CLOSED_FOLDERS_KEY, JSON.stringify([...next]));
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  };

  // Diálogos de carpetas
  const [newFolderState, setNewFolderState] = useState<{ espacio: string; conversation: string } | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolder, setRenamingFolder] = useState<{ espacio: Espacio; folder: CarpetaConversaciones } | null>(null);
  const [renameFolderName, setRenameFolderName] = useState("");
  const [deletingFolder, setDeletingFolder] = useState<{ espacio: Espacio; folder: CarpetaConversaciones } | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [busyFolder, setBusyFolder] = useState(false);

  const moveConversation = async (id: string, carpeta: string | null) => {
    const result = await send({ type: "move_conversation", conversation: id, carpeta });
    if (result.type === "error") {
      toast({ tone: "error", title: "No se pudo mover la conversación", description: result.message });
    }
  };

  const handleCreateFolder = async () => {
    if (!newFolderState || !newFolderName.trim()) return;
    setBusyFolder(true);
    setFolderError(null);
    const nombre = newFolderName.trim();
    const result = await send({
      type: "save_conversation_folder",
      espacio: newFolderState.espacio,
      id: "",
      nombre,
    });
    if (result.type === "error") {
      setFolderError(result.message);
      setBusyFolder(false);
      return;
    }
    const snapRes = await send({ type: "get_snapshot" });
    if (snapRes.type === "snapshot") {
      const updatedEspacio = snapRes.snapshot.espacios.find((e) => e.id === newFolderState.espacio);
      const created = updatedEspacio?.carpetas.find(
        (c) => c.nombre.toLowerCase() === nombre.toLowerCase(),
      );
      if (created && newFolderState.conversation) {
        await send({
          type: "move_conversation",
          conversation: newFolderState.conversation,
          carpeta: created.id,
        });
      }
    }
    setBusyFolder(false);
    setNewFolderState(null);
    setNewFolderName("");
  };

  const handleRenameFolder = async () => {
    if (!renamingFolder || !renameFolderName.trim()) return;
    setBusyFolder(true);
    setFolderError(null);
    const result = await send({
      type: "save_conversation_folder",
      espacio: renamingFolder.espacio.id,
      id: renamingFolder.folder.id,
      nombre: renameFolderName.trim(),
    });
    if (result.type === "error") {
      setFolderError(result.message);
      setBusyFolder(false);
      return;
    }
    setBusyFolder(false);
    setRenamingFolder(null);
    setRenameFolderName("");
  };

  const handleDeleteFolder = async () => {
    if (!deletingFolder) return;
    setBusyFolder(true);
    setFolderError(null);
    const result = await send({
      type: "remove_conversation_folder",
      espacio: deletingFolder.espacio.id,
      id: deletingFolder.folder.id,
    });
    if (result.type === "error") {
      setFolderError(result.message);
      setBusyFolder(false);
      return;
    }
    setBusyFolder(false);
    setDeletingFolder(null);
  };
  // Los multi-runs plegados (no se recuerda): de entrada, cada uno enseña sus carriles.
  const [closedGroups, setClosedGroups] = useState<Set<string>>(() => new Set());
  const toggleGroup = (id: string) => {
    const next = new Set(closedGroups);
    if (!next.delete(id)) next.add(id);
    setClosedGroups(next);
  };

  // Lista plegada (se recuerda).
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const toggleCollapsed = () => {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  };

  // Vista: agrupación, orden y filtros (se recuerda).
  const [view, setViewState] = useState<SidebarView>(loadView);
  const setView = (patch: Partial<SidebarView>) => {
    const next = { ...view, ...patch };
    setViewState(next);
    saveView(next);
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const viewButton = useRef<HTMLButtonElement>(null);

  /** Las opciones abiertas de una conversación, y bajo qué botón. */
  const [rowMenu, setRowMenu] = useState<{ id: string } | null>(null);
  const rowAnchor = useRef<HTMLElement | null>(null);
  const [internalRenaming, setInternalRenaming] = useState<string | null>(null);
  const renaming = editingConversation !== undefined ? editingConversation : internalRenaming;
  const setRenaming = (conversation: string | null) => {
    setInternalRenaming(conversation);
    onEditingConversationChange?.(conversation);
  };
  const [confirmDelete, setConfirmDelete] = useState<ConversationInfo | null>(null);
  const openRowMenu = (id: string, button: HTMLElement) => {
    if (rowMenu?.id === id) {
      setRowMenu(null);
      return;
    }
    rowAnchor.current = button;
    setRowMenu({ id });
  };

  /** Las opciones abiertas de un worktree (su espacio), y bajo qué botón. */
  const [worktreeMenu, setWorktreeMenu] = useState<string | null>(null);
  const worktreeAnchor = useRef<HTMLElement | null>(null);
  const openWorktreeMenu = (id: string, button: HTMLElement) => {
    if (worktreeMenu === id) {
      setWorktreeMenu(null);
      return;
    }
    worktreeAnchor.current = button;
    setWorktreeMenu(id);
  };
  /** El worktree que se está quitando: primero se confirma y, si tiene cambios sin confirmar, otra vez. */
  const [removing, setRemoving] = useState<{
    espacio: Espacio;
    dirty: boolean;
    busy: boolean;
    error: string | null;
  } | null>(null);
  const removeWorktree = async (forzar: boolean) => {
    if (!removing) return;
    const espacio = removing.espacio;
    setRemoving({ ...removing, busy: true, error: null });
    let result: CommandResult;
    try {
      result = await send({ type: "remove_worktree", espacio: espacio.id, forzar });
    } catch (error) {
      result = { type: "error", code: "internal", message: String(error) };
    }
    if (result.type !== "error") setRemoving(null);
    else if (!forzar && result.message === WORKTREE_DIRTY) setRemoving({ espacio, dirty: true, busy: false, error: null });
    else setRemoving({ espacio, dirty: forzar, busy: false, error: result.message });
  };

  // Los chats tienen su sección: no salen también en la lista de proyectos.
  const chats = chatsOf(state);
  const chatIds = new Set(chats.map((info) => info.conversacion.id));
  const [chatsCollapsed, setChatsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(CHATS_COLLAPSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const toggleChats = () => {
    setChatsCollapsed(!chatsCollapsed);
    try {
      localStorage.setItem(CHATS_COLLAPSED_KEY, String(!chatsCollapsed));
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  };
  const [allChats, setAllChats] = useState(false);
  // Los primeros, y el que se mira aunque quede más abajo.
  const shownChats = allChats
    ? chats
    : [
        ...chats.slice(0, CHATS_LIMIT),
        ...chats.slice(CHATS_LIMIT).filter((info) => info.conversacion.id === state.selected),
      ];

  const listed = state.conversations.filter((info) => !chatIds.has(info.conversacion.id));
  const visible = applyFilters(listed, state.approvals, state.tareas, view);
  const inWork = inWorkOf(visible);
  const { reviewsOf, hormigasOf } = buildProjectTree(visible, state.tareas);
  const [inWorkCollapsed, setInWorkCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(IN_WORK_COLLAPSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const toggleInWork = () => {
    setInWorkCollapsed(!inWorkCollapsed);
    try {
      localStorage.setItem(IN_WORK_COLLAPSED_KEY, String(!inWorkCollapsed));
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  };
  const setInWork = async (id: string, en_curso: boolean) => {
    const result = await send({ type: "set_in_work", conversation: id, en_curso });
    if (result.type === "error") {
      toast({ tone: "error", title: "No se pudo actualizar el estado", description: result.message });
    }
  };
  const grouped = view.groupBy === "project";
  const hasUnseen = state.conversations.some((info) => info.conversacion.sin_ver);

  const choice = <K extends "groupBy" | "sortConversations" | "sortProjects">(
    key: K,
    value: SidebarView[K],
    label: string,
  ) => ({
    label,
    value,
    checked: view[key] === value,
    onSelect: () => setView({ [key]: value }),
  });
  const flag = (
    key: "filterUnread" | "filterBlocked" | "filterHideWorkers" | "showProject" | "onlyArchived" | "showInWork",
    label: string,
    testId: string,
  ): MenuItem => ({
    kind: "check",
    label,
    testId,
    checked: view[key],
    onToggle: () => setView({ [key]: !view[key] }),
  });
  const menu: MenuItem[] = [
    {
      kind: "submenu",
      label: "Agrupar por",
      testId: "view-group-by",
      options: [
        choice("groupBy", "project", "Proyecto"),
        choice("groupBy", "status", "Estado"),
        choice("groupBy", "none", "Ninguno"),
      ],
    },
    {
      kind: "submenu",
      label: "Ordenar conversaciones",
      testId: "view-sort-conversations",
      options: [
        choice("sortConversations", "activity", "Última actividad"),
        choice("sortConversations", "title", "Título (A–Z)"),
      ],
    },
    ...(grouped
      ? ([
          {
            kind: "submenu",
            label: "Ordenar proyectos",
            testId: "view-sort-projects",
            options: [
              choice("sortProjects", "name", "Nombre (A–Z)"),
              choice("sortProjects", "activity", "Última actividad"),
            ],
          },
        ] satisfies MenuItem[])
      : []),
    { kind: "separator" },
    flag("filterUnread", "Solo sin ver", "view-filter-unread"),
    flag("filterBlocked", "Solo las que te necesitan", "view-filter-blocked"),
    flag("filterHideWorkers", "Ocultar workers", "view-filter-workers"),
    flag("showInWork", "Mostrar En curso", "view-show-in-work"),
    flag("onlyArchived", "Ver solo archivadas", "view-only-archived"),
    // El proyecto bajo el título solo tiene sentido fuera de la agrupación por proyecto.
    ...(grouped
      ? []
      : [
          { kind: "separator" } satisfies MenuItem,
          flag("showProject", "Proyecto bajo el título", "view-show-project"),
        ]),
    { kind: "separator" },
    {
      kind: "action",
      label: "Marcar todo como visto",
      testId: "view-mark-seen",
      disabled: !hasUnseen,
      onAction: onMarkAllSeen,
    },
  ];

  const row = (
    info: ConversationInfo,
    extra?: {
      worker?: string;
      review?: boolean;
      lane?: string;
      projectLabel?: string | null;
      attention?: Attention;
      onMarkDone?: () => void;
    },
  ) => {
    // Un worker de un hormiguero se llama como en el tablero; un coordinador con workers vivos lo lleva en el icono.
    const hormiga = info.conversacion.hormiga;
    const team = state.hormigueros.find((known) => known.id === (hormiga?.hormiguero ?? info.conversacion.id));
    const own = hormiga === null ? team : undefined;
    return (
      <ConversationButton
        key={info.conversacion.id}
        info={info}
        now={now}
        current={info.conversacion.id === state.selected}
        waiting={state.approvals.some((a) => a.conversation === info.conversacion.id)}
        attention={extra?.attention ?? attentionOf(info, state.approvals)}
        worker={extra?.worker}
        review={extra?.review ?? Boolean(info.conversacion.revisa_a)}
        lane={extra?.lane}
        projectLabel={extra?.projectLabel}
        anthillTitle={hormiga && team ? (workerTitle(team, info.conversacion.id) ?? undefined) : undefined}
        retired={hormiga && team ? workerOf(team, info.conversacion.id)?.eliminado === true : false}
        swarm={own ? hasLiveWorkers(own) : false}
        onMarkDone={extra?.onMarkDone}
        editing={renaming === info.conversacion.id}
        menuOpen={rowMenu?.id === info.conversacion.id}
        onSelect={() => onSelect(info.conversacion.id)}
        onArchive={() => onArchive(info.conversacion.id, !info.conversacion.archivada)}
        onPin={() => onPin(info.conversacion.id, !info.conversacion.fijada)}
        onMenu={(button) => openRowMenu(info.conversacion.id, button)}
        onRename={(title) => {
          setRenaming(null);
          onRename(info.conversacion.id, title);
        }}
        onCancelRename={() => setRenaming(null)}
      />
    );
  };

  /** Las opciones de una conversación: lo que ofrece depende de si está archivada o es un worker. */
  /** Pide otra vez el título al modelo auxiliar. Llega con el cambio de la conversación. */
  const generateTitle = async (id: string) => {
    const result = await send({ type: "regenerate_title", conversation: id });
    if (result.type === "error") toast({ tone: "error", title: "No se pudo generar el título", description: result.message });
  };

  const conversationMenu = (info: ConversationInfo): MenuItem[] => {
    const conversation = info.conversacion;
    const id = conversation.id;
    const espacio = state.espacios.find((e) => e.id === conversation.espacio);
    const attention = attentionOf(info, state.approvals);
    const busy = attention === "working" || attention === "blocked";
    const remove: MenuItem = {
      kind: "action",
      label: conversation.archivada ? "Eliminar definitivamente" : "Eliminar",
      testId: "conversation-delete-menu-item",
      icon: <IconTrash />,
      destructive: true,
      disabled: busy,
      onAction: () => setConfirmDelete(info),
    };
    if (conversation.archivada) {
      return [
        {
          kind: "action",
          label: "Restaurar",
          testId: "conversation-restore-menu-item",
          icon: <IconRestore />,
          onAction: () => onArchive(id, false),
        },
        remove,
      ];
    }
    const isWorker = conversation.tarea !== null || conversation.hormiga !== null;
    const copy: MenuItem = {
      kind: "flyout",
      label: "Copiar",
      testId: "conversation-copy-submenu",
      icon: <IconCopy />,
      options: [
        { label: "Nombre de la conversación", testId: "conversation-copy-name", onAction: () => copyText(conversation.titulo) },
        { label: "ID de la conversación", testId: "conversation-copy-id", onAction: () => copyText(id) },
        {
          label: "Nombre del proyecto",
          testId: "conversation-copy-project",
          onAction: () => copyText(espacioName(info, state.espacios)),
        },
        {
          label: "Carpeta de trabajo",
          testId: "conversation-copy-folder",
          onAction: () => copyText(conversation.raices[0]?.ruta ?? ""),
        },
      ],
    };
    return [
      {
        kind: "action",
        label: "Renombrar",
        testId: "conversation-rename-menu-item",
        icon: <IconEdit />,
        onAction: () => setRenaming(id),
      },
      ...(canGenerateTitle && !isWorker
        ? ([
            {
              kind: "action",
              label: "Generar título",
              testId: "generate-title",
              icon: <IconRefresh />,
              onAction: () => void generateTitle(id),
            },
          ] satisfies MenuItem[])
        : []),
      ...(isWorker
        ? []
        : ([
            {
              kind: "action",
              label: conversation.fijada ? "Desfijar" : "Fijar",
              testId: "conversation-pin-menu-item",
              icon: conversation.fijada ? <IconPinOff /> : <IconPin />,
              // Los atajos actúan sobre la conversación abierta: solo su menú los enseña.
              shortcut: id === state.selected ? shortcutLabel("pin") : undefined,
              onAction: () => onPin(id, !conversation.fijada),
            },
          ] satisfies MenuItem[])),
      {
        kind: "action",
        label: conversation.sin_ver ? "Marcar como leída" : "Marcar como no leída",
        testId: "conversation-mark-read-menu-item",
        icon: conversation.sin_ver ? <IconMarkRead /> : <IconMarkUnread />,
        onAction: () => (conversation.sin_ver ? onMarkSeen(id) : onMarkUnseen(id)),
      },
      ...(isWorker
        ? []
        : ([
            {
              kind: "action",
              label: conversation.en_curso ? "Marcar como hecha" : "Marcar como en curso",
              testId: conversation.en_curso ? "conversation-mark-done" : "conversation-mark-in-work",
              icon: <IconCheck />,
              onAction: () => void setInWork(id, !conversation.en_curso),
            },
          ] satisfies MenuItem[])),
      ...(isWorker || !espacio || espacio.chats
        ? []
        : ([
            {
              kind: "submenu",
              label: "Mover a carpeta",
              testId: "conversation-move-folder",
              options: [
                ...[...espacio.carpetas]
                  .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
                  .map((folder) => ({
                    label: folder.nombre,
                    value: folder.id,
                    checked: conversation.carpeta === folder.id,
                    onSelect: () => void moveConversation(id, folder.id),
                  })),
                {
                  label: "Sin carpeta",
                  value: "none",
                  checked: conversation.carpeta === null,
                  onSelect: () => void moveConversation(id, null),
                },
                {
                  label: "Nueva carpeta…",
                  value: "new",
                  checked: false,
                  onSelect: () => {
                    setNewFolderState({ espacio: espacio.id, conversation: id });
                    setNewFolderName("");
                    setFolderError(null);
                  },
                },
              ],
            },
          ] satisfies MenuItem[])),
      { kind: "separator" },
      copy,
      {
        kind: "action",
        label: "Exportar como Markdown…",
        testId: "export-conversation",
        icon: <IconDownload />,
        onAction: () => onExport(id),
      },
      ...(onSplit
        ? ([
            {
              kind: "flyout",
              label: "Dividir",
              testId: "conversation-split-submenu",
              icon: <IconSplit />,
              options: [
                // La que miras ya está a la vista: se divide con otra.
                {
                  label: "Dividir a la derecha",
                  testId: "conversation-split-right",
                  disabled: id === state.selected,
                  onAction: () => onSplit(id, "right"),
                },
                {
                  label: "Dividir hacia abajo",
                  testId: "conversation-split-down",
                  disabled: id === state.selected,
                  onAction: () => onSplit(id, "down"),
                },
              ],
            },
          ] satisfies MenuItem[])
        : []),
      ...(isWorker
        ? []
        : ([
            { kind: "separator" },
            {
              kind: "action",
              label: "Archivar",
              testId: "conversation-archive-menu-item",
              icon: <IconArchive />,
              shortcut: id === state.selected ? shortcutLabel("archive") : undefined,
              disabled: busy,
              onAction: () => onArchive(id, true),
            },
            remove,
          ] satisfies MenuItem[])),
    ];
  };
  const menuInfo = rowMenu ? state.conversations.find((info) => info.conversacion.id === rowMenu.id) : undefined;
  /** Fuera de un proyecto, cada fila dice a cuál pertenece (si se pide). */
  const flatRow = (info: ConversationInfo) =>
    row(info, { projectLabel: view.showProject ? espacioName(info, state.espacios) : null });

  /** «Claude Code · Sonnet»: la CLI de un carril y su modelo, si no es el predeterminado. */
  const laneLabel = (agente: string, modelo: string | null) => {
    const provider = state.providers.find((known) => known.id === agente);
    const name = provider?.nombre ?? agente;
    if (modelo === null) return name;
    return `${name} · ${provider?.modelos.find((known) => known.id === modelo)?.nombre ?? modelo}`;
  };
  /** Un multi-run y, si está desplegado, sus carriles. `flat`: fuera de un proyecto. */
  const multiRunRows = (group: GrupoParalelo, lanes: ConversationInfo[], flat: boolean) => {
    const attentionOfLane = (info: ConversationInfo) => {
      const lane = group.carriles.find((known) => known.conversacion === info.conversacion.id);
      return lane ? laneSummary(lane, info, undefined, state.approvals).attention : attentionOf(info, state.approvals);
    };
    const expanded = !closedGroups.has(group.id);
    return [
      <MultiRunRow
        key={`grupo:${group.id}`}
        group={group}
        attention={rollup(lanes.map(attentionOfLane))}
        current={openGroup === group.id}
        expanded={expanded}
        flat={flat}
        onOpen={() => onOpenGroup(group.id)}
        onToggle={() => toggleGroup(group.id)}
      />,
      ...(expanded
        ? lanes.map((info) =>
            row(info, {
              lane: laneLabel(info.conversacion.agente, info.conversacion.modelo),
              projectLabel: flat ? null : undefined,
              attention: attentionOfLane(info),
            }),
          )
        : []),
    ];
  };
  /** La fila de un worker: el nombre de su rol en Orquestar, el de su tablero en un hormiguero. */
  const workerRow = (worker: ConversationInfo) =>
    row(worker, {
      worker:
        worker.conversacion.hormiga?.nombre ??
        workerName(
          taskOfConversation(state.tareas, worker.conversacion.id),
          state.providers.find((p) => p.id === worker.conversacion.agente)?.nombre ?? worker.conversacion.agente,
        ),
    });
  /** Las filas de una entrada de la lista: una conversación suelta con sus workers, o un multi-run. */
  const entryRows = (
    entry: ListEntry,
    workersOf?: (id: string) => ConversationInfo[],
    reviewsOf?: (id: string) => ConversationInfo[],
  ) => {
    if (entry.kind === "multirun") return multiRunRows(entry.group, entry.lanes, workersOf === undefined);
    const info = entry.info;
    if (!workersOf) return [flatRow(info)];
    const workers = workersOf(info.conversacion.id);
    const reviews = reviewsOf ? reviewsOf(info.conversacion.id) : [];
    return [
      row(info),
      ...workers.map(workerRow),
      ...reviews.map((rev) =>
        row(rev, {
          review: true,
        }),
      ),
    ];
  };

  /** Las conversaciones de un proyecto o de un worktree, hasta «Ver todas» y con la que se mira. */
  const groupRows = (espacio: Espacio, conversations: ConversationInfo[]) => {
    // Los workers van debajo de su orquestador y las revisiones bajo la revisada.
    const { top, workersOf, reviewsOf: projectReviewsOf } = buildProjectTree(
      conversations,
      state.tareas,
      visible,
      view.showInWork,
    );
    // Los carriles de un multi-run van bajo la fila de su grupo.
    const entries = withMultiRuns(top, state.multiRuns);
    const all = showAll.has(espacio.id);
    const holdsSelected = (entry: ListEntry) =>
      entry.kind === "multirun"
        ? entry.group.id === openGroup || entry.lanes.some((lane) => lane.conversacion.id === state.selected)
        : entry.info.conversacion.id === state.selected ||
          workersOf(entry.info.conversacion.id).some((worker) => worker.conversacion.id === state.selected) ||
          projectReviewsOf(entry.info.conversacion.id).some((rev) => rev.conversacion.id === state.selected);
    // Las primeras, y la que se mira aunque quede más abajo.
    const shown = all
      ? entries
      : [...entries.slice(0, PROJECT_LIMIT), ...entries.slice(PROJECT_LIMIT).filter(holdsSelected)];
    return (
      <>
        {shown.map((entry) => entryRows(entry, workersOf, projectReviewsOf))}
        {entries.length > PROJECT_LIMIT && (
          <button
            type="button"
            data-testid="project-see-all"
            aria-expanded={all}
            onClick={() => {
              const next = new Set(showAll);
              if (!next.delete(espacio.id)) next.add(espacio.id);
              setShowAll(next);
            }}
            className="sidebar-row flex h-8 w-full items-center rounded-lg pl-[30px] text-left text-base text-secondary-foreground opacity-75 hover:bg-muted hover:opacity-100"
          >
            {all ? "Ver menos" : `Ver todas (${entries.length})`}
          </button>
        )}
      </>
    );
  };

  /** Una carpeta bajo su proyecto: su nombre, número, plegable, con renombrar y borrar, y sus conversaciones debajo. */
  const folderRows = (
    espacio: Espacio,
    { folder, conversations: folderConvs }: { folder: CarpetaConversaciones; conversations: ConversationInfo[] },
  ) => {
    const closed = closedFolders.has(folder.id);
    const shown = "opacity-0 group-hover/folder:opacity-100 group-focus-within/folder:opacity-100";
    return (
      <div key={folder.id} data-testid="folder-row" data-folder={folder.id}>
        <div className="group/folder relative">
          <button
            type="button"
            data-testid="folder-toggle"
            aria-expanded={!closed}
            onClick={() => toggleFolder(folder.id)}
            className="sidebar-row flex h-8 w-full min-w-0 items-center gap-2 rounded-lg pr-[60px] pl-[30px] text-left text-base text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground"
          >
            {closed ? (
              <IconFolder className="shrink-0 text-muted-foreground" />
            ) : (
              <IconFolderOpen className="shrink-0 text-muted-foreground" />
            )}
            <span data-testid="folder-name-label" className="min-w-0 flex-1 truncate">
              {folder.nombre}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {folderConvs.length}
            </span>
            <span className="shrink-0 text-muted-foreground">
              <IconChevronDown
                className="chevron"
                style={{ transform: closed ? "rotate(-90deg)" : undefined }}
              />
            </span>
          </button>
          <span className={`absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 ${shown}`}>
            <IconButton
              size={24}
              label="Renombrar"
              data-testid="folder-rename"
              onClick={() => {
                setRenamingFolder({ espacio, folder });
                setRenameFolderName(folder.nombre);
                setFolderError(null);
              }}
            >
              <IconEdit />
            </IconButton>
            <IconButton
              size={24}
              label="Borrar la carpeta"
              data-testid="folder-delete"
              onClick={() => {
                setDeletingFolder({ espacio, folder });
                setFolderError(null);
              }}
            >
              <IconTrash />
            </IconButton>
          </span>
        </div>
        {!closed && <div className="pl-[16px]">{groupRows(espacio, folderConvs)}</div>}
      </div>
    );
  };

  /** Un worktree bajo su proyecto: su rama, plegable, con su «+», su menú y sus conversaciones debajo. */
  const worktreeRows = ({ espacio, conversations }: ProjectGroup) => {
    const closed = closedProjects.has(espacio.id);
    const worst = rollup(visibleOfEspacio(visible, espacio).map((info) => attentionOf(info, state.approvals)));
    const branch = espacio.rama ?? espacio.nombre;
    const shown = worktreeMenu === espacio.id ? "opacity-100" : "opacity-0 group-hover/worktree:opacity-100 group-focus-within/worktree:opacity-100";
    return (
      <div key={espacio.id} data-testid="worktree-row" data-espacio={espacio.id} data-retired={espacio.retirado}>
        <div className="group/worktree relative">
          <button
            type="button"
            data-testid="worktree-toggle"
            aria-expanded={!closed}
            title={espacio.carpeta_identidad ?? undefined}
            onClick={() => toggleProject(espacio.id)}
            className="sidebar-row flex h-8 w-full min-w-0 items-center gap-2 rounded-lg pr-[60px] pl-[30px] text-left text-base text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground"
          >
            <IconBranch className="shrink-0 text-muted-foreground" />
            <span data-testid="worktree-branch-name" className="min-w-0 flex-1 truncate">
              {branch}
            </span>
            <span
              data-attention={worst}
              aria-label={ATTENTION_LABEL[worst]}
              className={`size-2 shrink-0 rounded-full ${dotClass(worst)}`}
            />
          </button>
          <span className={`absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 ${shown}`}>
            <Tooltip content="Nueva conversación en este worktree">
              <button
                type="button"
                data-testid="worktree-new"
                aria-label={`Nueva conversación en ${branch}`}
                disabled={!connected || espacio.retirado}
                onClick={() => onNewIn(espacio)}
                className={ROW_BUTTON}
              >
                <IconPlus />
              </button>
            </Tooltip>
            <Tooltip content="Opciones del worktree">
              <button
                type="button"
                data-testid="worktree-options"
                aria-label={`Opciones del worktree ${branch}`}
                aria-haspopup="menu"
                aria-expanded={worktreeMenu === espacio.id}
                onClick={(event) => openWorktreeMenu(espacio.id, event.currentTarget)}
                className={ROW_BUTTON}
              >
                <IconMore />
              </button>
            </Tooltip>
          </span>
        </div>
        {!closed && (
          <div className="pl-[22px]">
            {foldersOf({ espacio }, conversations).map((fg) => folderRows(espacio, fg))}
            {groupRows(
              espacio,
              conversations.filter(
                (c) =>
                  !c.conversacion.carpeta ||
                  !espacio.carpetas.some((f) => f.id === c.conversacion.carpeta),
              ),
            )}
          </div>
        )}
      </div>
    );
  };

  const worktreeItems = (espacio: Espacio): MenuItem[] => [
    {
      kind: "action",
      label: "Nueva conversación",
      testId: "worktree-new-conversation",
      icon: <IconPlus />,
      disabled: !connected || espacio.retirado,
      onAction: () => onNewIn(espacio),
    },
    {
      kind: "action",
      label: "Integrar en el proyecto…",
      testId: "worktree-integrate",
      icon: <IconBranch />,
      disabled: !connected || espacio.retirado,
      onAction: () => onIntegrateWorktree(espacio),
    },
    { kind: "separator" },
    {
      kind: "action",
      label: "Quitar worktree…",
      testId: "worktree-remove",
      icon: <IconTrash />,
      destructive: true,
      disabled: !connected || espacio.retirado,
      onAction: () => setRemoving({ espacio, dirty: false, busy: false, error: null }),
    },
  ];
  const worktreeMenuEspacio = worktreeMenu ? state.espacios.find((espacio) => espacio.id === worktreeMenu) : undefined;

  const byProject = () =>
    groupByProject(visible, state.espacios, view.sortProjects, view.sortConversations, view.showInWork).map(
      ({ espacio, conversations, worktrees }) => {
        const everything = [
          ...visibleOfEspacio(visible, espacio),
          ...worktrees.flatMap((worktree) => visibleOfEspacio(visible, worktree.espacio)),
        ];
        const worst = rollup(everything.map((info) => attentionOf(info, state.approvals)));
        const closed = closedProjects.has(espacio.id);
        // Un worktree se crea desde su proyecto principal, y solo si es un repositorio.
        const git = espacio.worktree_de === null && hasGit(espacio, state.conversations);
        return (
          <section key={espacio.id} className="mt-1.5">
            <div className="group/project relative">
              <h2 className="axes-ui" title={espacio.carpeta_identidad ?? undefined}>
                <button
                  type="button"
                  data-testid="project-toggle"
                  aria-expanded={!closed}
                  onClick={() => toggleProject(espacio.id)}
                  className={`sidebar-row flex h-8 w-full min-w-0 items-center gap-2 rounded-lg pl-2 text-left text-base text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground ${
                    git ? "pr-[60px]" : "pr-9"
                  }`}
                >
                  {closed ? <IconFolder className="shrink-0" /> : <IconFolderOpen className="shrink-0" />}
                  <span className="min-w-0 flex-1 truncate">{espacio.nombre}</span>
                  <span
                    data-testid="espacio-state"
                    data-attention={worst}
                    aria-label={ATTENTION_LABEL[worst]}
                    className={`size-2 shrink-0 rounded-full ${dotClass(worst)}`}
                  />
                </button>
              </h2>
              {git && (
                <IconButton
                  label="Nuevo worktree"
                  size={24}
                  data-testid="new-worktree"
                  data-project={espacio.id}
                  disabled={!connected}
                  onClick={() => onNewWorktree(espacio)}
                  className="absolute top-1 right-8 rounded-md opacity-0 focus-visible:opacity-100 disabled:opacity-0 group-hover/project:opacity-100"
                >
                  <IconBranch />
                </IconButton>
              )}
              <Tooltip content="Nueva conversación en este proyecto">
                <button
                  type="button"
                  data-testid="project-new"
                  data-project={espacio.id}
                  disabled={!connected}
                  aria-label={`Nueva conversación en ${espacio.nombre}`}
                  onClick={() => onNewIn(espacio)}
                  className={`absolute top-1 right-1 ${ROW_BUTTON} opacity-0 focus-visible:opacity-100 disabled:opacity-0 group-hover/project:opacity-100`}
                >
                  <IconPlus />
                </button>
              </Tooltip>
            </div>
            {!closed && (
              <>
                {foldersOf({ espacio }, conversations).map((fg) => folderRows(espacio, fg))}
                {groupRows(
                  espacio,
                  conversations.filter(
                    (c) =>
                      !c.conversacion.carpeta ||
                      !espacio.carpetas.some((f) => f.id === c.conversacion.carpeta),
                  ),
                )}
                {worktrees.map(worktreeRows)}
              </>
            )}
          </section>
        );
      },
    );

  const byStatus = () =>
    groupByStatus(visible, state.approvals, view.sortConversations).map((group) => (
      <section key={group.attention} className="mt-1.5">
        <h2 className="axes-ui flex h-8 items-center px-2 text-sm font-medium tracking-[-0.18px] text-muted-foreground">
          {group.label}
        </h2>
        {group.conversations.map(flatRow)}
      </section>
    ));

  const list =
    view.groupBy === "project"
      ? byProject()
      : view.groupBy === "status"
        ? byStatus()
        : withMultiRuns(sortConversations(visible, view.sortConversations), state.multiRuns).flatMap((entry) =>
            entryRows(entry),
          );

  const iconButton =
    "flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-secondary-foreground disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <aside
      id="sidebar"
      aria-label="Barra lateral"
      style={{ width }}
      className="flex min-h-0 shrink-0 flex-col overflow-hidden bg-sidebar"
    >
      <header className="flex items-center gap-1 px-2">
        <button
          type="button"
          data-testid="new-conversation"
          disabled={!connected}
          onClick={onNew}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-sidebar-secondary px-2 text-left text-base text-foreground hover:border-card-border disabled:opacity-50"
        >
          <IconPlus className="shrink-0" />
          <span className="truncate">Nueva conversación</span>
        </button>
        <IconButton
          label="Tareas programadas"
          data-testid="open-scheduled"
          disabled={!connected}
          onClick={onOpenScheduled}
        >
          <IconSchedule />
        </IconButton>
      </header>
      <Inbox
        items={inbox}
        disabled={!connected}
        onOpen={onSelect}
        onAllow={onAllow}
        onDeny={onDeny}
        onDismiss={onDismiss}
      />
      {/* Los chats: conversaciones sin proyecto, encima de los proyectos. */}
      <section aria-label="Chats" data-testid="chats-section" className="shrink-0">
        <div className="group/chats relative mx-2 mt-4 flex h-8 items-center gap-1 px-2">
          <button
            type="button"
            data-testid="chats-collapse"
            aria-expanded={!chatsCollapsed}
            aria-controls="sidebar-chats"
            onClick={toggleChats}
            className="flex min-w-0 items-center gap-1 rounded-lg text-sm font-medium tracking-[-0.18px] text-muted-foreground hover:text-secondary-foreground"
          >
            <span className="truncate">Chats</span>
            {/* Plegada, la flecha se ve siempre; desplegada, solo al pasar por la cabecera. */}
            <span
              className={`shrink-0 transition-opacity ${
                chatsCollapsed ? "" : "opacity-0 group-focus-within/chats:opacity-100 group-hover/chats:opacity-100"
              }`}
            >
              <IconChevronDown className="chevron" style={{ transform: chatsCollapsed ? "rotate(-90deg)" : undefined }} />
            </span>
          </button>
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <IconButton
              label="Nuevo chat"
              size={20}
              tone="muted"
              data-testid="new-chat"
              disabled={!connected}
              onClick={onNewChat}
              className="rounded-md"
            >
              <IconPlus />
            </IconButton>
          </div>
        </div>
        {!chatsCollapsed && chats.length > 0 && (
          <ScrollArea id="sidebar-chats" viewportClassName="max-h-[35vh] px-2 [overscroll-behavior:none]">
            <nav aria-label="Chats">
              {shownChats.map((info) => row(info, { projectLabel: null }))}
              {chats.length > CHATS_LIMIT && (
                <button
                  type="button"
                  data-testid="chats-show-more"
                  aria-expanded={allChats}
                  onClick={() => setAllChats(!allChats)}
                  className="sidebar-row flex h-8 w-full items-center rounded-lg pl-2 text-left text-base text-secondary-foreground opacity-75 hover:bg-muted hover:opacity-100"
                >
                  {allChats ? "Mostrar menos" : `Mostrar más (${chats.length})`}
                </button>
              )}
            </nav>
          </ScrollArea>
        )}
      </section>
      {/* En curso: conversaciones que no has terminado */}
      {grouped && view.showInWork && inWork.length > 0 && (
        <section aria-label="En curso" data-testid="in-work" className="shrink-0">
          <div className="group/in-work relative mx-2 mt-4 flex h-8 items-center gap-1 px-2">
            <button
              type="button"
              data-testid="in-work-collapse"
              aria-expanded={!inWorkCollapsed}
              aria-controls="sidebar-in-work"
              onClick={toggleInWork}
              className="flex min-w-0 items-center gap-1 rounded-lg text-sm font-medium tracking-[-0.18px] text-muted-foreground hover:text-secondary-foreground"
            >
              <span className="truncate">En curso</span>
              <span className="text-xs opacity-60">({inWork.length})</span>
              <span
                className={`shrink-0 transition-opacity ${
                  inWorkCollapsed ? "" : "opacity-0 group-focus-within/in-work:opacity-100 group-hover/in-work:opacity-100"
                }`}
              >
                <IconChevronDown className="chevron" style={{ transform: inWorkCollapsed ? "rotate(-90deg)" : undefined }} />
              </span>
            </button>
          </div>
          {!inWorkCollapsed && (
            <nav aria-label="En curso" id="sidebar-in-work" className="px-2">
              {inWork.flatMap((info) => [
                row(info, {
                  projectLabel: espacioName(info, state.espacios) || null,
                  onMarkDone: () => void setInWork(info.conversacion.id, false),
                }),
                // Los workers de un hormiguero cuelgan de su coordinador también aquí, donde éste se ve en curso.
                ...hormigasOf(info.conversacion.id).map(workerRow),
                ...reviewsOf(info.conversacion.id).map((rev) =>
                  row(rev, {
                    review: true,
                  }),
                ),
              ])}
            </nav>
          )}
        </section>
      )}
      {/* Cabecera de la lista: título plegable y acciones */}
      <div className="group/header relative mx-2 mt-4 flex h-8 shrink-0 items-center gap-1 px-2">
        <button
          type="button"
          data-testid="projects-collapse"
          aria-expanded={!collapsed}
          aria-controls="sidebar-list"
          onClick={toggleCollapsed}
          className="flex min-w-0 items-center gap-1 rounded-lg text-sm font-medium tracking-[-0.18px] text-muted-foreground hover:text-secondary-foreground"
        >
          <span className="truncate">
            {view.onlyArchived ? "Archivadas" : grouped ? "Proyectos" : "Conversaciones"}
          </span>
          {/* Plegada, la flecha se ve siempre; desplegada, solo al pasar por la cabecera. */}
          <span
            className={`shrink-0 transition-opacity ${
              collapsed ? "" : "opacity-0 group-focus-within/header:opacity-100 group-hover/header:opacity-100"
            }`}
          >
            <IconChevronDown className="chevron" style={{ transform: collapsed ? "rotate(-90deg)" : undefined }} />
          </span>
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Tooltip content="Opciones de vista">
            <button
              ref={viewButton}
              type="button"
              data-testid="view-options"
              aria-label="Opciones de vista"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className={iconButton}
            >
              <IconFilter />
            </button>
          </Tooltip>
          <Tooltip content="Crear nuevo proyecto">
            <button
              type="button"
              data-testid="new-project"
              aria-label="Crear nuevo proyecto"
              disabled={!connected}
              onClick={onNewProject}
              className={iconButton}
            >
              <IconFolderPlus />
            </button>
          </Tooltip>
          {menuOpen && (
            <Menu
              items={menu}
              label="Opciones de vista"
              anchorRef={viewButton}
              align="start"
              width={300}
              onClose={() => setMenuOpen(false)}
            />
          )}
        </div>
      </div>
      <ScrollArea id="sidebar-list" className="min-h-0 flex-1" viewportClassName="px-2 pb-2 [overscroll-behavior:none]">
        <nav aria-label="Conversaciones">
          {collapsed ? null : visible.length === 0 && listed.length > 0 ? (
            <p className="px-2 py-2 text-base text-muted-foreground" data-testid="list-empty">
              {view.onlyArchived ? "No hay conversaciones archivadas" : "Ninguna conversación coincide con el filtro"}
            </p>
          ) : (
            list
          )}
        </nav>
      </ScrollArea>
      <footer className="px-2 pb-2">
        <div className="flex h-8 items-center gap-2">
          <Tooltip content="Ajustes" shortcut={shortcutLabel("settings")}>
            <button
              type="button"
              data-testid="open-settings"
              onClick={onSettings}
              className="sidebar-row flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-base text-foreground hover:bg-sidebar-muted"
            >
              <IconSettings className="shrink-0" />
              Ajustes
            </button>
          </Tooltip>
          <p
            className="flex shrink-0 items-center gap-1.5 pr-2 text-sm text-muted-foreground"
            data-testid="connection"
            data-core-pid={state.connection.status === "connected" ? state.connection.corePid : undefined}
          >
            <span
              aria-hidden
              className={`size-2 rounded-full ${
                connected ? "bg-success" : state.connection.status === "lost" ? "bg-error" : "bg-warning"
              }`}
            />
            {connected && "Conectado al núcleo"}
            {state.connection.status === "connecting" && "Conectando con el núcleo…"}
            {state.connection.status === "lost" && "Sin núcleo"}
          </p>
        </div>
        {state.closeBehavior && (
          <button
            type="button"
            data-testid="forget-close"
            onClick={onForgetClose}
            className="mt-1 w-full text-sm text-muted-foreground underline"
          >
            Volver a preguntar al cerrar
          </button>
        )}
      </footer>
      {rowMenu && menuInfo && (
        <Menu
          items={conversationMenu(menuInfo)}
          label="Opciones de la conversación"
          anchorRef={rowAnchor}
          width={232}
          onClose={() => setRowMenu(null)}
        />
      )}
      {worktreeMenu && worktreeMenuEspacio && (
        <Menu
          items={worktreeItems(worktreeMenuEspacio)}
          label="Opciones del worktree"
          anchorRef={worktreeAnchor}
          width={232}
          onClose={() => setWorktreeMenu(null)}
        />
      )}
      {removing && (
        <Dialog
          // Con cambios sin confirmar es otro diálogo: el foco vuelve a entrar por «Cancelar».
          key={removing.dirty ? "dirty" : "clean"}
          testId="worktree-remove-dialog"
          title={`¿Quitar el worktree ${removing.espacio.rama ?? removing.espacio.nombre}?`}
          description={
            removing.dirty
              ? "Tiene cambios sin confirmar que se perderán."
              : "Se borra la carpeta del worktree. Su rama y sus conversaciones (archivadas) se conservan."
          }
          onClose={() => setRemoving(null)}
          footer={
            <>
              <Button
                size="md"
                variant="ghost"
                data-testid="worktree-remove-cancel"
                data-autofocus=""
                onClick={() => setRemoving(null)}
              >
                Cancelar
              </Button>
              {removing.dirty ? (
                <Button
                  size="md"
                  variant="destructive"
                  data-testid="worktree-remove-force"
                  disabled={removing.busy}
                  onClick={() => void removeWorktree(true)}
                >
                  Quitar de todos modos
                </Button>
              ) : (
                <Button
                  size="md"
                  variant="destructive"
                  data-testid="worktree-remove-confirm"
                  disabled={removing.busy}
                  onClick={() => void removeWorktree(false)}
                >
                  Quitar
                </Button>
              )}
            </>
          }
        >
          {removing.error && (
            <p role="alert" data-testid="worktree-remove-error" className="text-sm text-error">
              {removing.error}
            </p>
          )}
        </Dialog>
      )}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-title"
            data-testid="delete-dialog"
            className="w-full max-w-md rounded-xl border border-card-border bg-card shadow-dialog p-6"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setConfirmDelete(null);
              }
            }}
          >
            <h2 id="delete-title" className="text-lg font-medium">
              ¿Eliminar «{confirmDelete.conversacion.titulo}»?
            </h2>
            <p className="mt-2 text-secondary-foreground">
              Se borran la conversación y todos sus mensajes, y no se puede deshacer.
              {confirmDelete.conversacion.forma_trabajo === "orquestar" &&
                " Los hilos de sus workers se borran con ella."}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                // biome-ignore lint: lo seguro es lo que recibe el foco en un diálogo que borra.
                autoFocus
                data-testid="delete-cancel"
                className="rounded-lg border border-card-border bg-muted px-3 py-1.5 text-base font-medium hover:bg-secondary"
                onClick={() => setConfirmDelete(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                data-testid="delete-confirm"
                className="rounded-lg border border-error/50 bg-muted px-3 py-1.5 text-base font-medium text-error hover:bg-secondary"
                onClick={() => {
                  const id = confirmDelete.conversacion.id;
                  setConfirmDelete(null);
                  onDelete(id);
                }}
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
      {newFolderState && (
        <Dialog
          testId="new-folder-dialog"
          title="Nueva carpeta"
          onClose={() => {
            setNewFolderState(null);
            setFolderError(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setNewFolderState(null);
                  setFolderError(null);
                }}
              >
                Cancelar
              </Button>
              <Button
                data-testid="folder-submit"
                disabled={!newFolderName.trim() || busyFolder}
                onClick={() => void handleCreateFolder()}
              >
                Crear
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <Field label="Nombre" error={folderError ?? undefined}>
              <TextInput
                data-testid="folder-name"
                data-autofocus=""
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  setFolderError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newFolderName.trim() && !busyFolder) {
                    e.preventDefault();
                    void handleCreateFolder();
                  }
                }}
              />
            </Field>
          </div>
        </Dialog>
      )}
      {renamingFolder && (
        <Dialog
          testId="rename-folder-dialog"
          title="Renombrar carpeta"
          onClose={() => {
            setRenamingFolder(null);
            setFolderError(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setRenamingFolder(null);
                  setFolderError(null);
                }}
              >
                Cancelar
              </Button>
              <Button
                data-testid="folder-rename-submit"
                disabled={
                  !renameFolderName.trim() ||
                  renameFolderName.trim() === renamingFolder.folder.nombre ||
                  busyFolder
                }
                onClick={() => void handleRenameFolder()}
              >
                Guardar
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <Field label="Nombre" error={folderError ?? undefined}>
              <TextInput
                data-testid="folder-rename-input"
                data-autofocus=""
                value={renameFolderName}
                onChange={(e) => {
                  setRenameFolderName(e.target.value);
                  setFolderError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && renameFolderName.trim() && !busyFolder) {
                    e.preventDefault();
                    void handleRenameFolder();
                  }
                }}
              />
            </Field>
          </div>
        </Dialog>
      )}
      {deletingFolder && (
        <Dialog
          testId="delete-folder-dialog"
          title={`¿Borrar la carpeta ${deletingFolder.folder.nombre}?`}
          description="Las conversaciones vuelven al proyecto."
          onClose={() => {
            setDeletingFolder(null);
            setFolderError(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setDeletingFolder(null);
                  setFolderError(null);
                }}
              >
                Cancelar
              </Button>
              <Button
                variant="destructive"
                data-testid="folder-delete-confirm"
                disabled={busyFolder}
                onClick={() => void handleDeleteFolder()}
              >
                Borrar
              </Button>
            </>
          }
        >
          {folderError && (
            <p role="alert" className="text-sm text-error">
              {folderError}
            </p>
          )}
        </Dialog>
      )}
    </aside>
  );
}
