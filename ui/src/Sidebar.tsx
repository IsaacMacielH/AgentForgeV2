import { useRef, useState } from "react";
import { type Attention, attentionOf, dotClass, type InboxItem, rollup } from "./attention";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import {
  IconArchive,
  IconCopy,
  IconEdit,
  IconMarkRead,
  IconMarkUnread,
  IconMore,
  IconPin,
  IconPinOff,
  IconRestore,
  IconSplit,
  IconTrash,
} from "./icons";
import { Inbox } from "./Inbox";
import { Menu, type MenuItem } from "./Menu";
import {
  applyFilters,
  ATTENTION_LABEL,
  buildProjectTree,
  espacioName,
  groupByProject,
  groupByStatus,
  loadView,
  saveView,
  type SidebarView,
  sortConversations,
} from "./sidebarView";
import type { State } from "./store";
import { taskOfConversation, workerName } from "./tasks";

const COLLAPSED_KEY = "af.sidebar.proyectosPlegados";

// Iconos SVG en línea (stroke currentColor).
const SVG = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function IconFilter() {
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" {...SVG}>
      <line x1={1} y1={3} x2={13} y2={3} />
      <line x1={3} y1={7} x2={11} y2={7} />
      <line x1={5} y1={11} x2={9} y2={11} />
    </svg>
  );
}

function IconFolderPlus() {
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" {...SVG}>
      <path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h2.586a1 1 0 0 1 .707.293L6.5 3.5H11.5A1.5 1.5 0 0 1 13 5v5.5A1.5 1.5 0 0 1 11.5 12h-9A1.5 1.5 0 0 1 1 10.5z" />
      <line x1={7} y1={6} x2={7} y2={10} />
      <line x1={5} y1={8} x2={9} y2={8} />
    </svg>
  );
}

/** Flecha hacia abajo; con la lista plegada apunta a la derecha. */
function IconChevron({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      {...SVG}
      style={{ transform: collapsed ? "rotate(-90deg)" : undefined }}
    >
      <polyline points="2,4 6,8 10,4" />
    </svg>
  );
}

const ROW_BUTTON =
  "flex size-6 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground";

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
  current,
  waiting,
  attention,
  worker,
  projectLabel,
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
  current: boolean;
  waiting: boolean;
  attention: Attention;
  /** El nombre de su CLI, si es el hilo de un worker. */
  worker?: string;
  /**
   * Solo fuera de un proyecto (agrupada por estado o sin agrupar): sin sangría y, si es
   * texto, con el nombre del proyecto debajo.
   */
  projectLabel?: string | null;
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
  const indent = worker ? "pl-11 text-secondary-foreground" : projectLabel === undefined ? "pl-7" : "pl-3";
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
      data-testid="conversation-row"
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
        title={worker ? `Worker · ${worker} · ${ATTENTION_LABEL[attention]}` : ATTENTION_LABEL[attention]}
        aria-current={current}
        onClick={onSelect}
        className={`flex w-full flex-col rounded-lg py-1.5 pr-3 text-left text-base text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground group-hover/row:bg-sidebar-muted group-hover/row:text-foreground group-hover/row:pr-[88px] group-focus-within/row:pr-[88px] aria-[current=true]:bg-onyx-selected aria-[current=true]:text-foreground aria-[current=true]:shadow-row-selected ${
          menuOpen ? "pr-[88px]" : ""
        } ${indent}`}
      >
        <span className="flex w-full items-center gap-2">
          {worker && <span className="sr-only">Worker de {worker}: </span>}
          {conversation.fijada && (
            <span data-testid="pinned-mark" role="img" aria-label="Fijada" className="shrink-0 text-muted-foreground">
              <IconPin />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate">{conversation.titulo}</span>
          {dot && (
            <span
              aria-hidden
              className={`size-2 shrink-0 rounded-full group-hover/row:invisible group-focus-within/row:invisible ${dot}`}
            />
          )}
        </span>
        {projectLabel && <span className="truncate text-xs text-muted-foreground">{projectLabel}</span>}
      </button>
      <span className={`absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 ${shown}`}>
        {conversation.archivada ? (
          <button
            type="button"
            data-testid="conversation-restore"
            aria-label="Restaurar"
            title="Restaurar"
            onClick={onArchive}
            className={ROW_BUTTON}
          >
            <IconRestore />
          </button>
        ) : (
          worker === undefined && (
            <>
              <button
                type="button"
                data-testid="conversation-archive"
                aria-label="Archivar"
                title={busy ? "Espera a que termine o detén el turno para archivar" : "Archivar"}
                disabled={busy}
                onClick={onArchive}
                className={ROW_BUTTON}
              >
                <IconArchive />
              </button>
              <button
                type="button"
                data-testid="conversation-pin"
                aria-label={conversation.fijada ? "Desfijar" : "Fijar"}
                aria-pressed={conversation.fijada}
                title={conversation.fijada ? "Desfijar" : "Fijar"}
                onClick={onPin}
                className={ROW_BUTTON}
              >
                {conversation.fijada ? <IconPinOff /> : <IconPin />}
              </button>
            </>
          )
        )}
        <button
          type="button"
          data-testid="conversation-options"
          aria-label="Opciones"
          title="Opciones"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => onMenu(event.currentTarget)}
          className={ROW_BUTTON}
        >
          <IconMore />
        </button>
      </span>
    </div>
  );
}

/** Copia texto al portapapeles; sin permiso, no pasa nada. */
function copyText(text: string) {
  try {
    void navigator.clipboard?.writeText(text).catch(() => {});
  } catch {
    /* sin portapapeles: no se copia */
  }
}

export function Sidebar({
  state,
  inbox,
  onAllow,
  onDeny,
  onDismiss,
  onNew,
  onNewIn,
  onSelect,
  onForgetClose,
  onSettings,
  onNewProject,
  onMarkAllSeen,
  onRename,
  onPin,
  onArchive,
  onMarkUnseen,
  onMarkSeen,
  onDelete,
  onSplit,
}: {
  state: State;
  inbox: InboxItem[];
  onAllow: (approval: string) => void;
  onDeny: (approval: string) => void;
  onDismiss: (conversation: string) => void;
  onNew: () => void;
  /** Empieza una conversación en ese proyecto. */
  onNewIn: (espacio: Espacio) => void;
  onSelect: (id: string) => void;
  onForgetClose: () => void;
  onSettings: () => void;
  /** Elige una carpeta y empieza una conversación en ella. */
  onNewProject: () => void;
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
}) {
  const connected = state.connection.status === "connected";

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
  const [rowMenu, setRowMenu] = useState<{ id: string; top: number; left: number; above: number } | null>(null);
  const rowAnchor = useRef<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ConversationInfo | null>(null);
  const openRowMenu = (id: string, button: HTMLElement) => {
    if (rowMenu?.id === id) {
      setRowMenu(null);
      return;
    }
    rowAnchor.current = button;
    const box = button.getBoundingClientRect();
    setRowMenu({ id, top: box.bottom + 4, left: box.left, above: box.top - 4 });
  };

  const visible = applyFilters(state.conversations, state.approvals, state.tareas, view);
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
    key: "filterUnread" | "filterBlocked" | "filterHideWorkers" | "showProject" | "onlyArchived",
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

  const row = (info: ConversationInfo, extra?: { worker?: string; projectLabel?: string | null }) => (
    <ConversationButton
      key={info.conversacion.id}
      info={info}
      current={info.conversacion.id === state.selected}
      waiting={state.approvals.some((a) => a.conversation === info.conversacion.id)}
      attention={attentionOf(info, state.approvals)}
      worker={extra?.worker}
      projectLabel={extra?.projectLabel}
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

  /** Las opciones de una conversación: lo que ofrece depende de si está archivada o es un worker. */
  const conversationMenu = (info: ConversationInfo): MenuItem[] => {
    const conversation = info.conversacion;
    const id = conversation.id;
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
    const isWorker = conversation.tarea !== null;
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
      ...(isWorker
        ? []
        : ([
            {
              kind: "action",
              label: conversation.fijada ? "Desfijar" : "Fijar",
              testId: "conversation-pin-menu-item",
              icon: conversation.fijada ? <IconPinOff /> : <IconPin />,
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
      { kind: "separator" },
      copy,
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

  const byProject = () =>
    groupByProject(visible, state.espacios, view.sortProjects, view.sortConversations).map(
      ({ espacio, conversations }) => {
        const worst = rollup(conversations.map((info) => attentionOf(info, state.approvals)));
        // Los workers van debajo de su orquestador.
        const { top, workersOf } = buildProjectTree(conversations, state.tareas);
        return (
          <section key={espacio.id} className="mb-3">
            <div className="group flex items-center pr-1">
              <h2
                className="axes-ui flex min-w-0 flex-1 items-center gap-2 px-3 py-1 text-base text-secondary-foreground"
                title={espacio.carpeta_identidad ?? undefined}
              >
                <span className="min-w-0 flex-1 truncate">{espacio.nombre}</span>
                <span
                  data-testid="espacio-state"
                  data-attention={worst}
                  aria-label={ATTENTION_LABEL[worst]}
                  className={`size-2 shrink-0 rounded-full ${dotClass(worst)}`}
                />
              </h2>
              <button
                type="button"
                data-testid="project-new"
                data-project={espacio.id}
                disabled={!connected}
                aria-label={`Nueva conversación en ${espacio.nombre}`}
                title="Nueva conversación en este proyecto"
                onClick={() => onNewIn(espacio)}
                className="flex size-6 shrink-0 items-center justify-center rounded-lg text-secondary-foreground opacity-0 hover:bg-secondary hover:text-foreground focus-visible:opacity-100 disabled:opacity-0 group-hover:opacity-100"
              >
                <span aria-hidden>+</span>
              </button>
            </div>
            {top.map((info) => [
              row(info),
              ...workersOf(info.conversacion.id).map((worker) =>
                row(worker, {
                  worker: workerName(
                    taskOfConversation(state.tareas, worker.conversacion.id),
                    state.providers.find((p) => p.id === worker.conversacion.agente)?.nombre ??
                      worker.conversacion.agente,
                  ),
                }),
              ),
            ])}
          </section>
        );
      },
    );

  const byStatus = () =>
    groupByStatus(visible, state.approvals, view.sortConversations).map((group) => (
      <section key={group.attention} className="mb-3">
        <h2 className="axes-ui px-3 py-1 text-sm font-medium text-muted-foreground">{group.label}</h2>
        {group.conversations.map(flatRow)}
      </section>
    ));

  const list =
    view.groupBy === "project"
      ? byProject()
      : view.groupBy === "status"
        ? byStatus()
        : sortConversations(visible, view.sortConversations).map(flatRow);

  const iconButton =
    "flex size-6 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-secondary-foreground disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <aside className="flex min-h-0 w-[272px] flex-col border-r border-border bg-sidebar">
      <header className="p-3 pb-1">
        <button
          type="button"
          data-testid="new-conversation"
          disabled={!connected}
          onClick={onNew}
          className="w-full rounded-lg border border-border bg-sidebar-secondary px-3 py-2 text-left text-base font-medium hover:border-card-border disabled:opacity-50"
        >
          + Nueva conversación
        </button>
      </header>
      <Inbox
        items={inbox}
        disabled={!connected}
        onOpen={onSelect}
        onAllow={onAllow}
        onDeny={onDeny}
        onDismiss={onDismiss}
      />
      {/* Cabecera de la lista: título plegable y acciones */}
      <div className="group/header relative flex h-8 shrink-0 items-center gap-1 px-3">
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
            <IconChevron collapsed={collapsed} />
          </span>
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button
            ref={viewButton}
            type="button"
            data-testid="view-options"
            aria-label="Opciones de vista"
            title="Opciones de vista"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className={iconButton}
          >
            <IconFilter />
          </button>
          <button
            type="button"
            data-testid="new-project"
            aria-label="Crear nuevo proyecto"
            title="Crear nuevo proyecto"
            disabled={!connected}
            onClick={onNewProject}
            className={iconButton}
          >
            <IconFolderPlus />
          </button>
          {menuOpen && (
            <Menu
              items={menu}
              label="Opciones de vista"
              anchorRef={viewButton}
              placement="left-2 w-[300px]"
              onClose={() => setMenuOpen(false)}
            />
          )}
        </div>
      </div>
      <nav id="sidebar-list" aria-label="Conversaciones" className="min-h-0 flex-1 overflow-y-auto px-2">
        {collapsed ? null : visible.length === 0 && state.conversations.length > 0 ? (
          <p className="px-3 py-2 text-base text-muted-foreground" data-testid="list-empty">
            {view.onlyArchived ? "No hay conversaciones archivadas" : "Ninguna conversación coincide con el filtro"}
          </p>
        ) : (
          list
        )}
      </nav>
      <footer className="space-y-2 border-t border-border p-3">
        <button
          type="button"
          data-testid="open-settings"
          onClick={onSettings}
          className="w-full rounded-lg px-2 py-1.5 text-left text-base hover:bg-sidebar-muted"
        >
          Ajustes
        </button>
        <p
          className="flex items-center gap-2 text-sm text-secondary-foreground"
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
        {state.closeBehavior && (
          <button
            type="button"
            data-testid="forget-close"
            onClick={onForgetClose}
            className="w-full text-sm text-muted-foreground underline"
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
          fixedAt={{ top: rowMenu.top, left: rowMenu.left, above: rowMenu.above }}
          placement="w-[232px]"
          onClose={() => setRowMenu(null)}
        />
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
    </aside>
  );
}
