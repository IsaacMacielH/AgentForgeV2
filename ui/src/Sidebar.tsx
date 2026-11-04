import { useRef, useState } from "react";
import { type Attention, attentionOf, type InboxItem, rollup } from "./attention";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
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

const COLLAPSED_KEY = "af.sidebar.proyectosPlegados";

function dotClass(attention: Attention): string {
  switch (attention) {
    case "blocked":
      return "bg-attention";
    case "failed":
      return "bg-danger";
    case "working":
      return "bg-ink-soft animate-pulse";
    case "done":
      return "bg-ok";
    case "unknown":
      return "border border-ink-faint";
    case "idle":
      return "";
  }
}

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

function ConversationButton({
  info,
  current,
  waiting,
  attention,
  worker,
  projectLabel,
  onSelect,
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
  onSelect: () => void;
}) {
  // Ámbar solo para lo que requiere atención.
  const dot = dotClass(attention);
  const indent = worker ? "pl-11 text-ink-soft" : projectLabel === undefined ? "pl-7" : "pl-3";
  return (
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
      className={`flex w-full flex-col rounded-control py-1.5 pr-3 text-left text-[13px] hover:bg-hover aria-[current=true]:bg-raised ${indent}`}
    >
      <span className="flex w-full items-center gap-2">
        {worker && <span className="sr-only">Worker de {worker}: </span>}
        <span className="min-w-0 flex-1 truncate">{info.conversacion.titulo}</span>
        {dot && <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />}
      </span>
      {projectLabel && <span className="truncate text-[11px] text-ink-faint">{projectLabel}</span>}
    </button>
  );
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
    key: "filterUnread" | "filterBlocked" | "filterHideWorkers" | "showProject",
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
      onSelect={() => onSelect(info.conversacion.id)}
    />
  );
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
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1 text-[13px] font-medium"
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
                className="flex size-6 shrink-0 items-center justify-center rounded-control text-ink-soft opacity-0 hover:bg-hover hover:text-ink focus-visible:opacity-100 disabled:opacity-0 group-hover:opacity-100"
              >
                <span aria-hidden>+</span>
              </button>
            </div>
            {top.map((info) => [
              row(info),
              ...workersOf(info.conversacion.id).map((worker) =>
                row(worker, {
                  worker:
                    state.providers.find((p) => p.id === worker.conversacion.agente)?.nombre ??
                    worker.conversacion.agente,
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
        <h2 className="px-3 py-1 text-[12px] font-medium text-ink-faint">{group.label}</h2>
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
    "flex size-6 items-center justify-center rounded-control text-ink-faint hover:bg-hover hover:text-ink-soft disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <aside className="flex min-h-0 w-[272px] flex-col border-r border-line bg-sidebar/70">
      <header className="p-3 pb-1">
        <button
          type="button"
          data-testid="new-conversation"
          disabled={!connected}
          onClick={onNew}
          className="w-full rounded-control border border-line-strong px-3 py-2 text-left text-[13px] font-medium hover:bg-hover disabled:opacity-50"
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
          className="flex min-w-0 items-center gap-1 rounded-control text-[12px] text-ink-faint hover:text-ink-soft"
        >
          <span className="truncate">{grouped ? "Proyectos" : "Conversaciones"}</span>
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
          <p className="px-3 py-2 text-[13px] text-ink-faint">Ninguna conversación coincide con el filtro</p>
        ) : (
          list
        )}
      </nav>
      <footer className="space-y-2 border-t border-line p-3">
        <button
          type="button"
          data-testid="open-settings"
          onClick={onSettings}
          className="w-full rounded-control px-2 py-1.5 text-left text-[13px] hover:bg-hover"
        >
          Ajustes
        </button>
        <p
          className="flex items-center gap-2 text-xs text-ink-soft"
          data-testid="connection"
          data-core-pid={state.connection.status === "connected" ? state.connection.corePid : undefined}
        >
          <span
            aria-hidden
            className={`size-2 rounded-full ${
              connected ? "bg-ok" : state.connection.status === "lost" ? "bg-danger" : "bg-attention"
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
            className="w-full text-xs text-ink-faint underline"
          >
            Volver a preguntar al cerrar
          </button>
        )}
      </footer>
    </aside>
  );
}
