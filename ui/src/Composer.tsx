// El compositor (inventory.md, 6): un marco y, dentro, la tarjeta donde se escribe. Arriba, en el marco, la
// franja de 36 px con el proyecto, el entorno (las carpetas de la conversación) y, a la derecha, la forma de
// trabajo, que es de AgentForge. En la tarjeta, el campo y la fila de controles: añadir archivos, agente y
// modelo, permisos y el botón redondo, blanco con el micrófono si el campo está vacío y azul con la flecha
// si tiene texto.
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { type ClipboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { canAct, useShortcut } from "./shortcuts";
import { AgentPicker } from "./AgentPicker";
import { AnthillPicker } from "./AnthillPicker";
import { modeLabel as workModeLabel, stripAnthill } from "./anthill";
import { AttachmentStrip } from "./AttachmentStrip";
import { addAttachments, type Attachment, inside, pastedImages, removeAttachment } from "./attachments";
import { mergeText, onComposerInsert } from "./composerBus";
import { inspectAttachment, pasteAttachment, pickFiles, send } from "./core";
import {
  caretOnFirstLine,
  caretOnLastLine,
  loadDraft,
  loadHistory,
  noRecall,
  pushSent,
  type Recall,
  recallNewer,
  recallOlder,
  saveDraft,
  saveHistory,
} from "./drafts";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { CommandResult } from "./generated/CommandResult";
import type { Equipo } from "./generated/Equipo";
import type { EquipoAnthill } from "./generated/EquipoAnthill";
import type { FormaTrabajo } from "./generated/FormaTrabajo";
import type { ModoInfo } from "./generated/ModoInfo";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { ModeloReserva } from "./generated/ModeloReserva";
import type { OrigenComando } from "./generated/OrigenComando";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Raiz } from "./generated/Raiz";
import type { Rol } from "./generated/Rol";
import type { Skill } from "./generated/Skill";
import type { TextoGuardado } from "./generated/TextoGuardado";
import type { UsoTurno } from "./generated/UsoTurno";
import {
  IconAnthill,
  IconArrowForward,
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconComputer,
  IconEditNote,
  IconFile,
  IconFolder,
  IconFolderPlus,
  IconHub,
  IconLock,
  IconLockOpen,
  IconMic,
  IconPlus,
  IconSchool,
  IconShield,
  IconStop,
  IconTarget,
  IconVisibility,
} from "./icons";
import { InlinePicker, type PickerItem } from "./InlinePicker";
import {
  dictationCancel,
  dictationLabel,
  dictationStart,
  dictationStatus,
  dictationStop,
  type DictationState,
  isActive,
  mergeDictation,
} from "./dictation";
import { fileIndexFor, mentionText, rankMentions } from "./mentions";
import { filterTexts, findText, textsFor, toPickerItems } from "./savedTexts";
import { inShellMode, shellCommand } from "./shellMode";
import {
  activePreset,
  composerModeButtonLabel,
  MODES,
  nextClaudeShiftTabPreset,
  nextOpenCodeTabAgent,
  planCoordinationWarning,
  presetForAgent,
  presetIdFor,
} from "./permissions";
import type { Project } from "./projects";
import { effortLevels, keptEffort } from "./picker";
import {
  buildSlashPickerItems,
  type LocalSlashResolution,
  mergeProviderCommands,
  type PickedSlashCommand,
  resolveComposerSlashAction,
  type SlashPickerRow,
  slashRowExecutesOnEnter,
  unknownCodexSlash,
} from "./providerCommands";
import { ProviderNews } from "./ProviderNews";
import { teamRows, workingCount } from "./roles";
import type { FileEntry } from "./search";
import { canSteerNow } from "./steer";
import { isBusy } from "./store";
import { TeamPicker } from "./Team";
import { applyTrigger, findTrigger, type Trigger, type TriggerChar } from "./triggers";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { Popover } from "./ui/Popover";
import { Segmented } from "./ui/Segmented";
import { useToast } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";
import { UsageMeter } from "./UsageMeter";

/** Los disparadores que abren un selector en el campo. Las fases de comandos, snippets y skills añaden el suyo. */
const TRIGGERS: TriggerChar[] = ["@", "/", "#", "$"];

function skillItems(skills: Skill[], query: string): PickerItem[] {
  const projectSkills: Skill[] = [];
  const globalSkills: Skill[] = [];
  const seenNames = new Set<string>();

  for (const skill of skills) {
    if (skill.ambito === "proyecto") {
      if (!seenNames.has(skill.nombre)) {
        seenNames.add(skill.nombre);
        projectSkills.push(skill);
      }
    }
  }

  for (const skill of skills) {
    if (skill.ambito === "global") {
      if (!seenNames.has(skill.nombre)) {
        seenNames.add(skill.nombre);
        globalSkills.push(skill);
      }
    }
  }

  const combined = [...projectSkills, ...globalSkills];
  const needle = query.toLowerCase();
  const filtered =
    needle === ""
      ? combined
      : combined.filter(
          (s) => s.nombre.toLowerCase().includes(needle) || s.descripcion.toLowerCase().includes(needle),
        );

  return filtered.map((skill) => ({
    id: skill.nombre,
    label: skill.nombre,
    detail: skill.descripcion,
    icon: <IconSchool />,
  }));
}

/** El selector abierto: su disparador, sus filas, la activa y si aún se cargan. */
type PickerState = { trigger: Trigger; items: PickerItem[]; active: number; loading: boolean };

/** Un selector en píldora de 28 px, como los del compositor de la referencia. */
export const pickerPill =
  "inline-flex h-7 min-w-0 shrink-0 cursor-default items-center gap-1.5 rounded-full px-2 whitespace-nowrap text-secondary-foreground enabled:hover:bg-secondary enabled:hover:text-foreground focus-visible:bg-secondary focus-visible:text-foreground aria-expanded:bg-secondary aria-expanded:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

/** Cada modo con su icono, como el selector de permisos de la referencia (19-permissions-selector.png). */
const MODE_ICON: Record<ModoPermisos, ReactNode> = {
  solo_lectura: <IconVisibility />,
  preguntar: <IconLock />,
  aceptar_ediciones: <IconEditNote />,
  automatico: <IconShield />,
  acceso_total: <IconLockOpen />,
};

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Una carpeta de la conversación, en el panel del entorno. */
function RootRow({
  root,
  first,
  disabled,
  locked,
  onRemove,
  onGitInit,
  onRepoConfig,
}: {
  root: Raiz;
  first: boolean;
  disabled: boolean;
  locked: boolean;
  onRemove: () => void;
  onGitInit: () => void;
  onRepoConfig: (load: boolean) => void;
}) {
  return (
    <li data-testid="root-chip" className="flex min-w-0 items-start gap-2 rounded-lg px-2 py-1.5">
      <IconFolder className="mt-0.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <span className="block font-mono text-sm break-all text-foreground">{root.ruta}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          {root.es_git ? "Repositorio Git" : "Sin Git: los cambios no se verifican"}
          {first && root.estado_config === "cargada" && <span>· su configuración se carga</span>}
          {first && root.estado_config === "rechazada" && <span>· su configuración no se carga</span>}
        </span>
        {(!root.es_git || (first && (root.estado_config === "rechazada" || root.estado_config === "cargada"))) && (
          <span className="mt-1 -ml-2.5 flex flex-wrap gap-1">
            {!root.es_git && (
              <Button variant="ghost" disabled={disabled} onClick={onGitInit}>
                git init
              </Button>
            )}
            {first && root.estado_config === "rechazada" && (
              <Button variant="ghost" data-testid="config-load-later" disabled={disabled} onClick={() => onRepoConfig(true)}>
                Cargar su configuración
              </Button>
            )}
            {first && root.estado_config === "cargada" && (
              <Button variant="ghost" data-testid="config-unload" disabled={disabled} onClick={() => onRepoConfig(false)}>
                Dejar de cargar su configuración
              </Button>
            )}
          </span>
        )}
      </div>
      {!first && (
        <IconButton
          data-testid="root-remove"
          size={24}
          tone="muted"
          label={locked ? "Las carpetas se cambian entre turnos" : `Quitar ${root.ruta}`}
          disabled={disabled || locked}
          onClick={onRemove}
        >
          <IconClose size={14} />
        </IconButton>
      )}
    </li>
  );
}

/** El proyecto: elegir otro empieza en él una conversación nueva (15-project-selector.png). */
function ProjectPicker({
  name,
  projects,
  current,
  disabled,
  onNewIn,
  onOpenFolder,
}: {
  name: string;
  projects: Project[];
  current: string;
  disabled: boolean;
  onNewIn: (folder: string) => void;
  onOpenFolder: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useShortcut("project-picker", () => {
    if (!canAct(trigger.current)) return false;
    setOpen(true);
  });
  const items: MenuItem[] = [
    { kind: "heading", label: "Conversación nueva en" },
    ...projects.slice(0, 8).map(
      (project): MenuItem => ({
        kind: "radio",
        label: project.espacio.nombre,
        testId: "project-picker-item",
        icon: <IconFolder />,
        checked: project.espacio.id === current,
        onSelect: () => onNewIn(project.carpeta),
      }),
    ),
    { kind: "separator" },
    { kind: "action", label: "Otra carpeta…", testId: "project-picker-folder", icon: <IconFolderPlus />, onAction: onOpenFolder },
  ];
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-testid="project-picker"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Proyecto: ${name}`}
        disabled={disabled}
        onClick={() => setOpen((was) => !was)}
        className={`${pickerPill} max-w-[40%] shrink! text-base`}
      >
        <IconFolder className="shrink-0" />
        <span className="truncate">{name}</span>
        <IconChevronDown className="shrink-0" />
      </button>
      {open && <Menu label="Proyecto" anchorRef={trigger} side="top" onClose={() => setOpen(false)} items={items} width={280} />}
    </>
  );
}

/** El entorno: las carpetas de la conversación, con lo que se puede hacer con cada una (16-environment-selector.png). */
function EnvironmentPicker({
  roots,
  disabled,
  locked,
  onAddRoot,
  onRemoveRoot,
  onGitInit,
  onRepoConfig,
}: {
  roots: Raiz[];
  disabled: boolean;
  locked: boolean;
  onAddRoot: () => void;
  onRemoveRoot: (root: string) => void;
  onGitInit: (root: string) => void;
  onRepoConfig: (load: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useShortcut("environment-picker", () => {
    if (!canAct(trigger.current)) return false;
    setOpen(true);
  });
  const label = roots.length === 1 ? "Carpeta local" : `${roots.length} carpetas`;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-testid="environment-picker"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Carpetas: ${label}`}
        onClick={() => setOpen((was) => !was)}
        className={`${pickerPill} max-w-[30%] shrink! text-sm`}
      >
        <IconComputer className="shrink-0" />
        <span className="truncate">{label}</span>
        <IconChevronDown className="shrink-0" />
      </button>
      {open && (
        <Popover label="Carpetas" testId="roots" anchorRef={trigger} side="top" width={420} onClose={() => setOpen(false)} className="p-1">
          <p className="px-2 pt-1.5 pb-1 text-sm text-muted-foreground">Carpetas de esta conversación</p>
          <ul className="flex flex-col">
            {roots.map((root, index) => (
              <RootRow
                key={root.id}
                root={root}
                first={index === 0}
                disabled={disabled}
                locked={locked}
                onRemove={() => onRemoveRoot(root.id)}
                onGitInit={() => onGitInit(root.id)}
                onRepoConfig={onRepoConfig}
              />
            ))}
          </ul>
          <div className="-mx-1 my-1 h-px shrink-0 bg-border" />
          <Button
            variant="ghost"
            data-testid="add-root"
            disabled={disabled || locked}
            icon={<IconFolderPlus />}
            onClick={onAddRoot}
            className="justify-start self-start"
          >
            Añadir carpeta
          </Button>
        </Popover>
      )}
    </>
  );
}

/** Directo, Orquestar o Anthill, con su equipo o sus modelos de worker. */
function WorkMode({
  conversation,
  providers,
  roles,
  disabled,
  open,
  onOpen,
  pendingAnthill,
  onPendingAnthill,
  onChange,
  onEditRoles,
}: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  roles: Rol[];
  disabled: boolean;
  /** El panel abierto: el compositor también lo abre, si el núcleo pide los modelos de los workers. */
  open: boolean;
  onOpen: (open: boolean) => void;
  /** Anthill elegido sin ningún modelo: no se envía hasta que se marque el primero. */
  pendingAnthill: boolean;
  onPendingAnthill: (pending: boolean) => void;
  onChange: (forma: FormaTrabajo, equipo: Equipo, anthill: EquipoAnthill) => Promise<CommandResult>;
  onEditRoles: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const forma = conversation.conversacion.forma_trabajo;
  const team = conversation.conversacion.equipo;
  const anthill = conversation.conversacion.anthill;
  const rows = teamRows(roles, team, providers);
  // Lo que enseña el panel: Anthill puede estar elegido sin haberse enviado todavía.
  const shown = pendingAnthill ? "anthill" : forma;
  const close = () => {
    onOpen(false);
    onPendingAnthill(false);
  };
  const send = (next: FormaTrabajo, equipo: Equipo, modelos: EquipoAnthill) => {
    void onChange(next, equipo, modelos).then((result) => {
      if (result.type === "error") toast({ title: result.message, tone: "error" });
    });
  };
  const pick = (value: FormaTrabajo) => {
    onPendingAnthill(false);
    // Sin modelos no se puede pasar a Anthill: se elige, se ve el selector y se envía al marcar uno.
    if (value === "anthill" && anthill.modelos.length === 0) {
      onPendingAnthill(true);
      return;
    }
    send(value, team, anthill);
  };
  // El «pendiente» se apaga cuando la conversación ya es Anthill, no al marcar el modelo: entre una cosa y
  // la otra el panel enseñaría la forma anterior, el selector se desmontaría y el foco caería al body.
  useEffect(() => {
    if (pendingAnthill && forma === "anthill") onPendingAnthill(false);
  }, [pendingAnthill, forma, onPendingAnthill]);
  const pickModels = (next: EquipoAnthill) => send("anthill", team, next);
  return (
    <>
      <Tooltip content="Directo: la CLI trabaja sola. Orquestar: reparte tareas entre roles. Anthill: un enjambre que se coordina en un tablero.">
        <button
          ref={trigger}
          type="button"
          data-testid="work-mode"
          data-forma={forma}
          aria-expanded={open}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => (open ? close() : onOpen(true))}
          className={`${pickerPill} text-sm`}
        >
          {forma === "anthill" ? <IconAnthill className="shrink-0" /> : <IconHub className="shrink-0" />}
          <span className="truncate">{workModeLabel(forma, workingCount(rows), anthill.modelos.length)}</span>
          <IconChevronDown className="shrink-0" />
        </button>
      </Tooltip>
      {open && (
        <Popover
          label="Forma de trabajo"
          testId="work-mode-panel"
          anchorRef={trigger}
          side="top"
          align="end"
          width={340}
          onClose={close}
          className="p-3"
        >
          <Segmented
            label="Forma de trabajo"
            optionTestId="work-mode"
            value={shown}
            onChange={pick}
            options={[
              { value: "directo", label: "Directo" },
              { value: "orquestar", label: "Orquestar" },
              { value: "anthill", label: "Anthill", icon: <IconAnthill /> },
            ]}
          />
          <p className="mt-2 text-sm text-secondary-foreground">
            {shown === "orquestar"
              ? "Reparte tareas entre workers y recibe sus resultados."
              : shown === "anthill"
                ? "Los workers trabajan a la vez y se coordinan en un tablero."
                : "La CLI trabaja sola en esta conversación."}
          </p>
          {shown === "orquestar" && (
            <TeamPicker
              rows={rows}
              team={team}
              onChange={(next) => send("orquestar", next, anthill)}
              onEditRoles={() => {
                onOpen(false);
                onEditRoles();
              }}
            />
          )}
          {shown === "anthill" && (
            <AnthillPicker conversation={conversation} providers={providers} value={anthill} onChange={pickModels} />
          )}
        </Popover>
      )}
    </>
  );
}

/** Los preajustes del respaldo, mientras el proveedor aún no cargó. */
function fallbackPresets(): ModoInfo[] {
  return MODES.map((entry) => ({
    id: entry.value,
    etiqueta: entry.label,
    modo: entry.value,
    cobertura: "",
    descripcion: entry.description,
    barrera: true,
    pide_confirmacion: entry.value === "acceso_total",
  }));
}

/** Los preajustes de esta CLI, con el respaldo de siempre si aún no cargó. */
function permissionPresets(provider: ProviderInfo | undefined): ModoInfo[] {
  const modes = provider?.modos ?? [];
  return modes.length > 0 ? modes : fallbackPresets();
}

/** El preajuste canónico de su categoría es el primero del manifiesto: ese conserva su `data-testid` de siempre. */
function presetRowId(rows: readonly ModoInfo[], entry: ModoInfo): string {
  const canonical = rows.find((candidate) => candidate.modo === entry.modo)?.id === entry.id;
  return `mode-select-${entry.modo}${canonical ? "" : `-${entry.id}`}`;
}

/**
 * Los permisos de la conversación: cada preajuste nativo con su nombre, lo que hace en esta CLI y, si no es una
 * barrera, la etiqueta que lo dice. En un proveedor con agentes de sesión (OpenCode) el mismo menú elige agente
 * y permisos, porque su `Plan` es un agente de solo lectura.
 */
function ModePicker({
  conversation,
  provider,
  disabled,
  lastWritable,
  onPreset,
  open: controlledOpen,
  onOpenChange,
}: {
  conversation: ConversationInfo;
  provider: ProviderInfo | undefined;
  disabled: boolean;
  /** El último preajuste de escritura: al salir de `Plan` se vuelve a él si no pide confirmación. */
  lastWritable: ModoInfo | undefined;
  onPreset: (preset: ModoInfo, agent: string | null) => void;
  /** El menú abierto desde fuera (p. ej. `/permissions` en el compositor); sin valor, manda su botón. */
  open?: boolean;
  /** Avisa de cada apertura y cierre, si el menú lo gobierna quien lo abre. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const trigger = useRef<HTMLButtonElement>(null);
  const conv = conversation.conversacion;
  const rows = permissionPresets(provider);
  const agents = provider?.agentes_sesion ?? [];
  const preset = activePreset(provider, conv);
  const label = composerModeButtonLabel(provider, conv);
  const activeAgent = agents.find((entry) => entry.id === conv.agente_sesion) ?? agents[0];
  // `Plan` es de solo lectura: mientras esté, los permisos no se eligen.
  const readOnlyAgent = activeAgent?.id === "plan";
  const permissionItems: MenuItem[] = rows
    .filter((entry) => agents.length === 0 || entry.modo !== "solo_lectura")
    .map(
      (entry): MenuItem => ({
        kind: "radio",
        label: entry.etiqueta,
        description: entry.descripcion,
        testId: presetRowId(rows, entry),
        icon: MODE_ICON[entry.modo],
        checked: entry.id === preset?.id,
        disabled: readOnlyAgent,
        muted: readOnlyAgent,
        trailing: entry.barrera ? undefined : "Sin barrera",
        onSelect: () => onPreset(entry, agents.length > 0 ? (activeAgent?.id ?? null) : null),
      }),
    );
  const agentItems: MenuItem[] = agents.map(
    (entry): MenuItem => ({
      kind: "radio",
      label: entry.nombre,
      description: entry.descripcion,
      testId: `mode-select-agent-${entry.id}`,
      checked: entry.id === activeAgent?.id,
      onSelect: () => {
        const target = presetForAgent(rows, entry.id, lastWritable);
        if (target) onPreset(target, entry.id);
      },
    }),
  );
  const items: MenuItem[] =
    agents.length > 0
      ? [
          { kind: "heading", label: "Agente" },
          ...agentItems,
          { kind: "separator" },
          { kind: "heading", label: "Permisos" },
          ...permissionItems,
        ]
      : [{ kind: "heading", label: "Permisos" }, ...permissionItems];
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-testid="mode-select"
        data-value={conv.modo_permisos}
        data-preset={preset?.id}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Modo de permisos: ${label}`}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className={`${pickerPill} ml-auto text-sm`}
      >
        <span className="flex shrink-0">{MODE_ICON[conv.modo_permisos]}</span>
        {label}
        <IconChevronUp className="shrink-0" />
      </button>
      {open && (
        <Menu label="Modo de permisos" anchorRef={trigger} side="top" align="end" width={360} onClose={() => setOpen(false)} items={items} />
      )}
    </>
  );
}

export function Composer({
  conversation,
  locked,
  provider,
  providers,
  presets,
  favorites,
  fallback = null,
  projectName,
  projects,
  isChat,
  onPick,
  onFavorite,
  onSavePreset,
  onRemovePreset,
  onRefresh,
  onMultiRun,
  disabled,
  onSend,
  onSendAsGoal,
  canUseGoals,
  onOpenGoal,
  onQueue,
  onStop,
  onMode,
  onAddRoot,
  onRemoveRoot,
  onGitInit,
  onRepoConfig,
  onWorkMode,
  onNewIn,
  onOpenFolder,
  roles,
  onEditRoles,
  savedTexts,
  onOpenTui,
  lastUsage,
  autoFocus = true,
  onShell,
  onNewConversation,
  onRenameConversation,
  onForkConversation,
  onFocusTitleEditing,
}: {
  conversation: ConversationInfo;
  /** Su TUI está abierta: no se puede escribir aquí. */
  locked: boolean;
  provider: ProviderInfo | undefined;
  providers: ProviderInfo[];
  presets: Preset[];
  favorites: string[];
  /** El modelo de reserva guardado, para el selector. */
  fallback?: ModeloReserva | null;
  /** El nombre de su proyecto. */
  projectName: string;
  /** Los proyectos conocidos, para empezar en otro una conversación nueva. */
  projects: Project[];
  /** Es un chat: no tiene proyecto ni entorno que elegir, y su carpeta no necesita Git. */
  isChat: boolean;
  onPick: (agent: string, model: string | null, effort: string | null) => void;
  onFavorite: (agent: string, model: string, favorite: boolean) => void;
  onSavePreset: (name: string) => void;
  onRemovePreset: (preset: string) => void;
  onRefresh: () => void;
  /** Abre el lanzador de multi-runs con lo escrito. Resuelve `true` si se lanzó: entonces el compositor se vacía. */
  onMultiRun: (text: string) => Promise<boolean>;
  disabled: boolean;
  /** El mensaje. Resuelve con lo que contestó el núcleo: si es un error, se recupera lo escrito. */
  onSend: (text: string, attachments: string[], commandSource: OrigenComando | null) => Promise<CommandResult>;
  /** Fija el mensaje como objetivo y lo envía. Resuelve `false` si el núcleo lo rechazó. */
  onSendAsGoal: (text: string, attachments: string[], commandSource: OrigenComando | null) => Promise<boolean>;
  /** Hay modelo auxiliar: sin él no hay objetivos. */
  canUseGoals: boolean;
  /** Abre el diálogo del objetivo que ya está en marcha. */
  onOpenGoal: () => void;
  /** Pone el mensaje en la cola del turno en curso. Resuelve `false` si el núcleo lo rechazó. */
  onQueue: (text: string, attachments: string[], commandSource: OrigenComando | null) => Promise<boolean>;
  /** Abre la terminal interactiva de la conversación, con la orden ya escrita si se pasa una. Sin él (la ventana pequeña), no hay botón de terminal. */
  onOpenTui?: (initialCommand?: string) => void;
  onStop: () => void;
  onMode: (mode: ModoPermisos, preset: string | null, agent: string | null) => void;
  onAddRoot: () => void;
  onRemoveRoot: (root: string) => void;
  onGitInit: (root: string) => void;
  onRepoConfig: (load: boolean) => void;
  onWorkMode: (forma: FormaTrabajo, equipo: Equipo, anthill: EquipoAnthill) => Promise<CommandResult>;
  /** Una conversación nueva en esa carpeta. */
  onNewIn: (folder: string) => void;
  /** Una conversación nueva en una carpeta que se elige. */
  onOpenFolder: () => void;
  /** Los roles de worker, para el equipo de Orquestar. */
  roles: Rol[];
  /** Abre Ajustes en sus roles. */
  onEditRoles: () => void;
  /** Los comandos y los snippets guardados, para el selector de «/». */
  savedTexts: TextoGuardado[];
  /** El consumo del último turno que lo informó, para el detalle del consumo. */
  lastUsage: UsoTurno | null;
  /** Toma el foco al aparecer. Con varios chats a la vez, solo el activo. */
  autoFocus?: boolean;
  /** Ejecuta un comando en la terminal del proyecto. Resuelve `false` si falló. */
  onShell: (command: string) => Promise<boolean>;
  /** Una conversación nueva en el mismo espacio, con el mismo proveedor y modelo (`/clear`, `/new`). */
  onNewConversation?: () => void;
  /** Renombra la conversación activa (`/rename <título>`). */
  onRenameConversation?: (title: string) => void;
  /** Bifurca desde el último mensaje cargado (`/fork`); sin mensajes, avisa quien la recibe. */
  onForkConversation?: () => void;
  /** Enfoca la edición del título en la barra lateral (`/rename` sin título). */
  onFocusTitleEditing?: () => void;
}) {
  const inputId = useId();
  const id = conversation.conversacion.id;
  const [text, setText] = useState(() => loadDraft(id));
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dictation, setDictation] = useState<DictationState>("idle");
  const [dictationError, setDictationError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  // El panel de la forma de trabajo y si Anthill está elegido sin modelos todavía.
  const [workOpen, setWorkOpen] = useState(false);
  // Los paneles de modelo y de permisos, abiertos también desde `/model`, `/effort` y `/permissions`.
  const [agentOpen, setAgentOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [pendingAnthill, setPendingAnthill] = useState(false);
  // El próximo mensaje será el objetivo de la conversación.
  const [armed, setArmed] = useState(false);
  const toast = useToast();
  const input = useRef<HTMLTextAreaElement>(null);
  // El texto es de la conversación en la que se escribió, aunque se cambie de conversación.
  const textFor = useRef(id);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Por dónde va el recorrido de los mensajes enviados con ↑ y ↓.
  const recall = useRef<Recall>(noRecall);

  // Al cambiar de conversación (no en el primer render), se carga su borrador y se deja de recorrer.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (isActive(dictation)) {
      void dictationCancel();
      setDictation("idle");
      setDictationError(null);
    }
    textFor.current = id;
    setText(loadDraft(id));
    recall.current = noRecall;
  }, [id]);

  // Lo escrito se guarda con un respiro de 300 ms, siempre con el id de la conversación en que se escribió.
  useEffect(() => {
    const owner = textFor.current;
    draftTimer.current = setTimeout(() => {
      draftTimer.current = null;
      saveDraft(owner, text);
    }, 300);
    return () => {
      if (draftTimer.current !== null) {
        clearTimeout(draftTimer.current);
        draftTimer.current = null;
      }
    };
  }, [text, id]);

  // Al desmontar, se guarda de inmediato lo último que había.
  const latest = useRef({ owner: id, text });
  latest.current = { owner: textFor.current, text };
  useEffect(() => () => saveDraft(latest.current.owner, latest.current.text), []);

  useEffect(() => {
    if (!isActive(dictation)) return;
    const timer = setInterval(() => {
      void dictationStatus().then((status) => {
        setDictation(status.state);
        if (status.state === "error") {
          setDictationError(status.error ?? null);
        }
      });
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [dictation]);

  useEffect(() => {
    return () => {
      void dictationCancel();
    };
  }, []);

  const handleDictate = async () => {
    if (dictation === "transcribing") return;
    if (dictation === "starting" || dictation === "listening" || dictation === "stopping") {
      setDictation("stopping");
      try {
        const text = await dictationStop();
        setText((t) => mergeDictation(t, text));
        setDictation("idle");
        input.current?.focus();
      } catch (err) {
        setDictationError(typeof err === "string" ? err : String(err));
        setDictation("error");
      }
    } else {
      setDictationError(null);
      setDictation("starting");
      try {
        await dictationStart();
      } catch (err) {
        setDictationError(typeof err === "string" ? err : String(err));
        setDictation("error");
      }
    }
  };

  const handleDictateCancel = async () => {
    try {
      await dictationCancel();
    } finally {
      setDictation("cancelled");
      input.current?.focus();
    }
  };

  // Ctrl+L o Ctrl+I: al campo de escribir (con el chat dividido, el del panel enfocado).
  useShortcut("focus-composer", () => {
    if (!canAct(input.current)) return false;
    input.current.focus();
  });
  const root = useRef<HTMLDivElement>(null);
  const running = isBusy(conversation.turn);
  const queued = conversation.turn.state === "queued";
  const mode = conversation.conversacion.modo_permisos;
  const roots = conversation.conversacion.raices;
  const agent = provider?.nombre ?? "la CLI";
  const modos = permissionPresets(provider);
  // El preajuste nativo de la conversación, y el último de escritura que de verdad llegó a tener: al volver
  // desde `Plan` se usa ese, no el que se pidió y se canceló en el diálogo de confirmación.
  const current = activePreset(provider, conversation.conversacion);
  const lastWritable = useRef<ModoInfo | undefined>(undefined);
  useEffect(() => {
    if (current && current.modo !== "solo_lectura") lastWritable.current = current;
  }, [current]);
  const warning = planCoordinationWarning(conversation.conversacion, provider);
  const noGit = roots.find((candidate) => !candidate.es_git);
  const isWorker = conversation.conversacion.tarea !== null;
  // Enviar ahora, en caliente dentro del turno (`PP-10`): solo corriendo, con un proveedor que lo
  // admite y fuera de un hilo de worker (de Orquestar o de un hormiguero, que es de solo lectura).
  const steerOk = canSteerNow({
    turn: conversation.turn,
    admiteSteer: provider?.admite_steer,
    esWorker: isWorker || conversation.conversacion.hormiga !== null,
  });
  const goalRunning = conversation.conversacion.objetivo?.estado === "activo";
  const goalLabel = !canUseGoals
    ? "Los objetivos necesitan un modelo auxiliar (Ajustes → Proveedores)"
    : goalRunning
      ? "Ya hay un objetivo en marcha"
      : armed
        ? "El próximo mensaje será el objetivo"
        : "Convertir el próximo mensaje en un objetivo";

  // El campo crece con lo escrito: de 40 px a 300 px (inventory.md, 6).
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 300)}px`;
  });

  // Con un turno en curso también se adjunta: el mensaje irá a la cola.
  const canAttach = !disabled && !locked;

  /** Aplica un preajuste nativo: si pide confirmación, la pide App antes de que llegue a la conversación. */
  const applyPreset = (entry: ModoInfo, agent: string | null) => {
    onMode(entry.modo, presetIdFor(provider, entry), agent);
  };
  const addSettled = (results: PromiseSettledResult<Attachment>[]) => {
    const accepted = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const refused = results.find((result) => result.status === "rejected");
    let error = refused ? String(refused.reason) : null;
    setAttachments((current) => {
      const added = addAttachments(current, accepted);
      error = error ?? added.error;
      return added.list;
    });
    setAttachError(error);
  };

  const attach = async (paths: string[]) => addSettled(await Promise.allSettled(paths.map(inspectAttachment)));

  // Una captura copiada no tiene archivo: la ventana la guarda y se adjunta como los demás.
  const paste = (event: ClipboardEvent) => {
    const images = pastedImages(event.clipboardData);
    if (images.length === 0) return;
    event.preventDefault();
    if (!canAttach) return;
    void Promise.allSettled(
      images.map(async (image) => pasteAttachment(new Uint8Array(await image.arrayBuffer()))),
    ).then(addSettled);
  };

  // Tauri recibe el arrastre de Windows y da las rutas: vale soltar en cualquier parte del chat.
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const canAttachRef = useRef(canAttach);
  canAttachRef.current = canAttach;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const over = (position: { x: number; y: number }) => {
      const zone = root.current?.closest("main") ?? root.current;
      const ratio = window.devicePixelRatio || 1;
      return !!zone && inside(zone.getBoundingClientRect(), position.x / ratio, position.y / ratio);
    };
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") {
        setDropping(false);
        return;
      }
      const here = canAttachRef.current && over(payload.position);
      if (payload.type === "drop") {
        setDropping(false);
        if (here) void attachRef.current(payload.paths);
      } else {
        setDropping(here);
      }
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);

  // Otras partes de la ventana (la franja de la cola al editar) ponen texto y adjuntos en este campo.
  useEffect(
    () =>
      onComposerInsert(id, (insert) => {
        setText((current) => mergeText(current, insert.text));
        if (insert.attachments && insert.attachments.length > 0) void attachRef.current(insert.attachments);
        input.current?.focus();
      }),
    [id],
  );

  // El selector en línea: «@» al principio de una palabra ofrece los archivos de las carpetas de la conversación,
  // y «/» al principio del mensaje, los comandos guardados que valen en su proyecto.
  const frame = useRef<HTMLFormElement>(null);
  const pickerId = `${inputId}-picker`;
  const [picker, setPicker] = useState<PickerState | null>(null);
  /** El disparador que se está atendiendo, para no volver a pedir lo mismo. */
  const pickerTrigger = useRef<Trigger | null>(null);
  /** El archivo de cada fila, por su id. */
  const pickerFiles = useRef(new Map<string, FileEntry>());
  /** El comando de cada fila, por su id. */
  const pickerTexts = useRef(new Map<string, TextoGuardado>());
  // La fila de barra elegida: su origen manda como command_source al enviar (D1). Si el usuario borra
  // o cambia el /nombre inicial, deja de valer y el envío cae en la precedencia de lo tecleado a mano.
  const [pickedCommand, setPickedCommand] = useState<PickedSlashCommand | null>(null);
  // El token de Codex avisado al pulsar Enviar, o null sin aviso en pantalla.
  const [unknownSlash, setUnknownSlash] = useState<string | null>(null);

  useEffect(() => {
    if (!pickedCommand) return;
    const nombre = "/" + pickedCommand.name;
    const sigue =
      text === nombre ||
      text.startsWith(nombre + " ") ||
      text.startsWith(nombre + "\t") ||
      text.startsWith(nombre + "\n");
    if (!sigue) setPickedCommand(null);
  }, [text, pickedCommand]);

  // Al cambiar lo escrito, el aviso de Codex ya no habla de este texto.
  // biome-ignore lint: basta el texto para retirarlo.
  useEffect(() => setUnknownSlash(null), [text]);
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;

  const closePicker = () => {
    pickerTrigger.current = null;
    setPicker(null);
  };

  // Otra conversación, otro índice.
  // biome-ignore lint: se cierra justo al cambiar de conversación.
  useEffect(closePicker, [id]);

  const fileItems = (files: FileEntry[]): PickerItem[] => {
    const several = conversationRef.current.conversacion.raices.length > 1;
    pickerFiles.current = new Map(files.map((file) => [`${file.root}:${file.path}`, file]));
    return files.map((file) => ({
      id: `${file.root}:${file.path}`,
      label: file.name,
      detail: several ? [folderName(file.rootPath), file.dir].filter(Boolean).join("/") : file.dir || undefined,
      icon: <IconFile />,
    }));
  };

  /** Tras cada cambio del texto o del cursor: abre, filtra o cierra el selector. */
  const updatePicker = (value: string, start: number, end: number) => {
    const trigger = start === end ? findTrigger(value, start, TRIGGERS) : null;
    // Sin snippets que valgan en este proyecto, «#» es texto normal. «/» siempre abre: lleva `/anthill`.
    const espacio = conversation.conversacion.espacio;
    const commands = trigger?.char === "/" ? textsFor(savedTexts, "comando", espacio) : [];
    const snippets = trigger?.char === "#" ? textsFor(savedTexts, "snippet", espacio) : [];
    if (!trigger || (trigger.char === "#" && snippets.length === 0)) {
      if (pickerTrigger.current) closePicker();
      return;
    }
    const previous = pickerTrigger.current;
    if (previous && previous.start === trigger.start && previous.query === trigger.query) return;
    pickerTrigger.current = trigger;
    if (trigger.char === "/") {
      pickerTexts.current = new Map(commands.map((texto) => ["af:" + texto.id, texto]));
      const providerCommands = mergeProviderCommands(provider?.comandos ?? [], conversation.comandos_proyecto ?? []);
      const rows = buildSlashPickerItems({
        providerName: agent,
        providerCommands,
        savedCommands: commands,
        query: trigger.query,
      });
      // Sin ninguna fila (ni anthill, ni proveedor, ni AgentForge), la barra es texto: el selector
      // no se monta y el campo no lleva aria-expanded.
      if (rows.length === 0) {
        closePicker();
        return;
      }
      setPicker({
        trigger,
        items: rows.map((row) => (row.origin === "builtin" ? { ...row, icon: <IconAnthill /> } : row)),
        active: 0,
        loading: false,
      });
      return;
    }
    if (trigger.char === "#") {
      setPicker({ trigger, items: toPickerItems(filterTexts(snippets, trigger.query), "#"), active: 0, loading: false });
      return;
    }
    if (trigger.char === "$") {
      setPicker((old) => ({ trigger, items: old?.items ?? [], active: 0, loading: true }));
      void send({ type: "list_skills", espacio: conversationRef.current.conversacion.espacio }).then(
        (res) => {
          if (pickerTrigger.current !== trigger) return;
          if (res.type !== "skills") {
            setPicker({ trigger, items: [], active: 0, loading: false });
            return;
          }
          setPicker({ trigger, items: skillItems(res.skills, trigger.query), active: 0, loading: false });
        },
        () => {
          if (pickerTrigger.current === trigger) setPicker({ trigger, items: [], active: 0, loading: false });
        },
      );
      return;
    }
    setPicker((old) => ({ trigger, items: old?.items ?? [], active: 0, loading: true }));
    void fileIndexFor(conversationRef.current).then(
      (index) => {
        if (pickerTrigger.current !== trigger) return;
        setPicker({ trigger, items: fileItems(rankMentions(index, trigger.query)), active: 0, loading: false });
      },
      () => {
        if (pickerTrigger.current === trigger) setPicker({ trigger, items: [], active: 0, loading: false });
      },
    );
  };

  /**
   * Elegir una fila. Un archivo: su ruta sustituye lo escrito tras la arroba. Un comando: el campo queda con
   * `/nombre ` y el cursor detrás, listo para los argumentos. Un snippet: su texto sustituye a `#nombre`, almohadilla
   * incluida, y se puede retocar antes de enviar.
   */
  const pickItem = (item: PickerItem) => {
    if (!picker) return;
    const { trigger } = picker;
    const caret = trigger.start + 1 + trigger.query.length;
    let replacement: string;
    // `applyTrigger` conserva el carácter del disparador; para un snippet se le pasa una posición antes, y así la
    // almohadilla también desaparece.
    let replaced = trigger;
    if (trigger.char === "#") {
      const snippet = findText(savedTexts, item.id);
      if (!snippet) return;
      replacement = snippet.texto;
      replaced = { ...trigger, start: trigger.start - 1 };
    } else if (trigger.char === "/") {
      const row = item as SlashPickerRow;
      // `applyTrigger` conserva la barra inicial: a la fila se le pasa el nombre sin ella, para que
      // elegir /compact deje "/compact " y no "//compact ".
      replacement = row.name;
      if (row.origin === "proveedor") {
        setPickedCommand({
          name: row.name,
          source: "proveedor",
          accion: row.accion ?? "enviar_texto",
          ruta_skill: row.ruta_skill ?? null,
        });
      } else if (row.origin === "agent_forge") {
        const texto = pickerTexts.current.get(row.id);
        if (!texto) return;
        setPickedCommand({ name: row.name, source: "agent_forge", accion: "enviar_texto", ruta_skill: null });
      } else {
        setPickedCommand(null);
      }
    } else if (trigger.char === "$") {
      // `applyTrigger` conserva el $: se pone solo el nombre.
      replacement = item.id;
    } else {
      const file = pickerFiles.current.get(item.id);
      if (!file) return;
      replacement = mentionText(conversationRef.current.conversacion.raices, file.root, file.path).slice(1);
    }
    const result = applyTrigger(text, replaced, caret, replacement);
    setText(result.text);
    recall.current = noRecall;
    closePicker();
    requestAnimationFrame(() => input.current?.setSelectionRange(result.caret, result.caret));
  };

  /** Lo que valida un `/nombre` antes de despacharlo: la fila elegida y los modelos y niveles de ahora. */
  const slashExtras = (picked: PickedSlashCommand | null = pickedCommand) => ({
    picked,
    models: (provider?.modelos ?? []).map((entry) => entry.id),
    effortLevels: effortLevels(provider, conversation.conversacion.modelo),
  });

  /**
   * Ejecuta lo resuelto para un `/nombre` mapeado, sin gastar un turno: abre su selector, aplica el
   * ajuste o lanza la acción del proveedor. Devuelve si lo ha consumido; con `text`, el envío sigue
   * como siempre. El campo se vacía salvo aviso de argumento inválido, que deja lo escrito para corregirlo.
   */
  const executeSlash = (resolution: LocalSlashResolution): boolean => {
    if (resolution.type === "text") return false;
    if (resolution.type === "notice") {
      toast({ title: resolution.message, tone: "warning" });
      return true;
    }
    const sentText = text;
    const sentCommand = pickedCommand;
    // El guardado con retardo del texto consumido no debe llegar después de borrarlo.
    if (draftTimer.current !== null) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    setText("");
    setPickedCommand(null);
    setArmed(false);
    saveDraft(id, "");
    closePicker();
    const providerId = provider?.id ?? conversation.conversacion.agente;
    switch (resolution.type) {
      case "open_model_picker":
      case "open_effort_picker":
        setAgentOpen(true);
        return true;
      case "open_permission_picker":
        setModeOpen(true);
        return true;
      case "set_model":
        onPick(providerId, resolution.model, keptEffort(provider, resolution.model, conversation.conversacion.esfuerzo));
        return true;
      case "set_effort":
        onPick(providerId, conversation.conversacion.modelo, resolution.effort);
        return true;
      case "set_plan": {
        const preset =
          modos.find((entry) => entry.id === "plan") ?? modos.find((entry) => entry.modo === "solo_lectura");
        if (preset) {
          applyPreset(preset, provider?.agentes_sesion.some((entry) => entry.id === "plan") ? "plan" : null);
        }
        return true;
      }
      case "new_conversation":
        onNewConversation?.();
        return true;
      case "rename":
        onRenameConversation?.(resolution.title);
        return true;
      case "focus_title":
        onFocusTitleEditing?.();
        return true;
      case "fork":
        onForkConversation?.();
        return true;
      case "rpc":
        void send({ type: "run_provider_action", conversation: id, action: resolution.action }).then((result) => {
          if (result.type === "error") {
            // P. ej. /compact antes del primer turno: se dice y lo escrito vuelve al campo.
            toast({ title: result.message, tone: "error" });
            setText((current) => current || sentText);
            setPickedCommand(sentCommand);
            return;
          }
          saveDraft(id, "");
          saveHistory(pushSent(loadHistory(), sentText));
        });
        return true;
    }
  };

  /**
   * Abre la TUI con lo escrito como orden preparada (PP-08): el núcleo la guarda saneada y sin
   * ejecutarla, y el panel ofrece escribirla cuando el prompt esté listo. El campo se limpia.
   */
  const openTuiWithText = (raw: string) => {
    if (!onOpenTui) return;
    const orden = raw.trim();
    onOpenTui(orden || undefined);
    if (draftTimer.current !== null) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    setText("");
    setPickedCommand(null);
    setArmed(false);
    saveDraft(id, "");
    closePicker();
  };

  const hasContent = !!text.trim() || attachments.length > 0;
  // Sin nada escrito el botón no envía, pero no se apaga: solo se apaga si no se puede escribir.
  const blocked = disabled || locked || isActive(dictation);
  // Envía lo escrito tal cual, con el origen de la fila de barra elegida si la hubo. El aviso de
  // Codex se mira antes, en submit, más abajo; el modo shell se resuelve aquí dentro.
  const sendNow = () => {
    if (blocked || !hasContent) return;
    closePicker();
    const shellCmd = attachments.length === 0 ? shellCommand(text) : null;
    if (shellCmd !== null) {
      void onShell(shellCmd).then((ok) => {
        if (ok) {
          if (draftTimer.current !== null) {
            clearTimeout(draftTimer.current);
            draftTimer.current = null;
          }
          setText("");
          saveDraft(id, "");
        }
      });
      return;
    }
    const sentText = text;
    const sent = attachments;
    const sentCommand = pickedCommand;
    const commandSource = sentCommand?.source ?? null;
    setPickedCommand(null);
    // El guardado con retardo del texto enviado no debe llegar después de borrarlo.
    if (draftTimer.current !== null) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    setText("");
    setAttachments([]);
    setAttachError(null);
    // Armado y sin turno en curso, el mensaje se fija como objetivo. Con un turno en curso, un objetivo no se
    // encola: el mensaje va a la cola como siempre. En los dos casos se desarma.
    const asGoal = armed && !running;
    if (armed) {
      setArmed(false);
      if (running) toast({ title: "Un objetivo no se puede encolar: fíjalo cuando termine el turno.", tone: "warning" });
    }
    // Con un turno en curso, el mensaje va a la cola; si no, se envía.
    const done = (ok: boolean) => {
      if (!ok) {
        setText((current) => current || sentText);
        setAttachments((current) => (current.length > 0 ? current : sent));
        setPickedCommand(sentCommand);
        return;
      }
      saveDraft(id, "");
      saveHistory(pushSent(loadHistory(), sentText));
    };
    if (running) {
      void onQueue(
        sentText,
        sent.map((attachment) => attachment.ruta),
        commandSource,
      ).then(done);
    } else if (asGoal) {
      void onSendAsGoal(
        sentText,
        sent.map((attachment) => attachment.ruta),
        commandSource,
      ).then(done);
    } else {
      void onSend(
        sentText,
        sent.map((attachment) => attachment.ruta),
        commandSource,
      ).then((result) => {
        // `/anthill` sin modelos: el núcleo pide elegirlos. Se abre el selector con Anthill ya elegido y lo
        // escrito sigue en el campo.
        if (
          result.type === "error" &&
          stripAnthill(sentText) !== null &&
          result.message.includes("elige antes los modelos")
        ) {
          setPendingAnthill(true);
          setWorkOpen(true);
        }
        done(result.type !== "error");
      });
    }
  };

  // Enviar ahora (`PP-10`): el texto entra en el turno en curso, sin pasar por la cola. Solo texto:
  // con adjuntos en el campo, el botón se apaga y Enter sigue mandándolos a la cola.
  const steerNow = () => {
    if (!steerOk || blocked || !text.trim() || attachments.length > 0) return;
    closePicker();
    const sentText = text;
    if (draftTimer.current !== null) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    setText("");
    void send({ type: "steer_message", conversation: id, text: sentText }).then((result) => {
      if (result.type === "error") {
        toast({ title: result.message, tone: "error" });
        setText((current) => current || sentText);
        return;
      }
      saveDraft(id, "");
      saveHistory(pushSent(loadHistory(), sentText));
    });
  };

  const submit = () => {
    if (blocked || !hasContent) return;
    closePicker();
    const mergedCommands = mergeProviderCommands(provider?.comandos ?? [], conversation.comandos_proyecto ?? []);
    // Las órdenes mapeadas (control local o RPC del proveedor) se ejecutan aquí, sin crear turno; con
    // adjuntos son un mensaje como cualquier otro. La fila de AgentForge elegida nunca se intercepta.
    if (attachments.length === 0) {
      const resolution = resolveComposerSlashAction(
        text,
        provider?.id ?? conversation.conversacion.agente,
        mergedCommands,
        slashExtras(),
      );
      if (executeSlash(resolution)) return;
    }
    // Aviso sin bloqueo en Codex: un /nombre tecleado a mano que Codex no conoce no gasta un turno a
    // ciegas; la franja sobre el compositor deja elegir enviarlo como texto o abrir la terminal.
    // Con una fila elegida no hay aviso: su origen ya lo dice (y lo manda command_source).
    const token =
      pickedCommand === null
        ? unknownCodexSlash({
            providerId: provider?.id ?? conversation.conversacion.agente,
            text,
            providerCommands: mergedCommands,
            savedCommands: textsFor(savedTexts, "comando", conversation.conversacion.espacio),
          })
        : null;
    if (token !== null) {
      setUnknownSlash(token);
      return;
    }
    sendNow();
  };

  // El lanzador empieza con lo escrito; si se lanzó, el encargo ya salió y el compositor se vacía.
  const multiRun = () => {
    void onMultiRun(text).then((launched) => {
      if (!launched) return;
      if (draftTimer.current !== null) {
        clearTimeout(draftTimer.current);
        draftTimer.current = null;
      }
      // Al cambiar al primer carril este compositor se desmonta y guarda lo último: que sea el vacío.
      latest.current = { owner: id, text: "" };
      setText("");
      saveDraft(id, "");
    });
  };

  return (
    <div ref={root} className="mx-auto w-full max-w-[816px] px-6 pb-6">
      {warning && (
        <div
          data-testid="plan-coordination-warning"
          className="mb-1.5 rounded-md border border-card-border bg-card px-2.5 py-2 text-sm"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 text-warning">{warning.message}</span>
            <Button data-testid="plan-coordination-fix" onClick={() => applyPreset(warning.targetPreset, warning.targetAgent)}>
              Cambiar a {warning.targetPreset.etiqueta}
            </Button>
          </div>
          {warning.notice && (
            <p data-testid="plan-coordination-notice" className="mt-1 text-muted-foreground">
              {warning.notice}
            </p>
          )}
        </div>
      )}
      {pickedCommand?.accion === "abrir_tui" && (
        <div
          data-testid="command-tui-strip"
          className="mb-1.5 rounded-md border border-card-border bg-card px-2.5 py-2 text-sm"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 text-foreground">
              {"/" + pickedCommand.name + " solo funciona en la terminal interactiva"}
            </span>
            {onOpenTui && (
              <Button data-testid="command-tui-open" onClick={() => openTuiWithText(text)}>
                Abrir terminal
              </Button>
            )}
          </div>
        </div>
      )}
      {unknownSlash && (
        <div
          data-testid="codex-unknown-slash"
          className="mb-1.5 rounded-md border border-card-border bg-card px-2.5 py-2 text-sm"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 text-warning">Codex no tiene la orden {unknownSlash}.</span>
            {onOpenTui && (
              <Button
                data-testid="codex-unknown-open-tui"
                onClick={() => {
                  setUnknownSlash(null);
                  openTuiWithText(text);
                }}
              >
                Abrir terminal
              </Button>
            )}
            <Button
              data-testid="codex-unknown-send-text"
              variant="primary"
              onClick={() => {
                setUnknownSlash(null);
                sendNow();
              }}
            >
              Enviar como texto
            </Button>
          </div>
        </div>
      )}
      {provider && (
        <ProviderNews
          provider={provider}
          className="mb-1.5"
          onDismiss={(providerId) => {
            void send({ type: "dismiss_provider_news", provider: providerId });
          }}
        />
      )}
      <form
        ref={frame}
        data-testid="composer"
        data-dropping={dropping || undefined}
        className={`composer-shadow rounded-composer-frame bg-onyx-frame p-px shadow-composer-frame ${dropping ? "ring-2 ring-primary/60" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onPaste={paste}
      >
        {/* La franja del marco: proyecto y entorno a la izquierda; la forma de trabajo a la derecha. */}
        <div data-testid="composer-strip" className="flex h-9 min-w-0 items-center gap-0.5 px-1.5">
          {isChat ? (
            <span data-testid="composer-chat" className="ml-1 min-w-0 truncate text-sm text-muted-foreground">
              Chat sin proyecto
            </span>
          ) : (
            <>
              <ProjectPicker
                name={projectName || folderName(roots[0]?.ruta ?? "")}
                projects={projects}
                current={conversation.conversacion.espacio}
                disabled={disabled}
                onNewIn={onNewIn}
                onOpenFolder={onOpenFolder}
              />
              <EnvironmentPicker
                roots={roots}
                disabled={disabled}
                locked={running}
                onAddRoot={onAddRoot}
                onRemoveRoot={onRemoveRoot}
                onGitInit={onGitInit}
                onRepoConfig={onRepoConfig}
              />
            </>
          )}
          {noGit && !isChat && (
            // Sin sitio, el aviso se recorta antes que los selectores, con puntos suspensivos; el botón queda entero.
            <>
              <span data-testid="root-no-git" className="ml-1 min-w-0 shrink-[1000] truncate text-sm text-muted-foreground">
                sin Git, sin diff verificado
              </span>
              <Button
                variant="ghost"
                data-testid="root-git-init"
                disabled={disabled}
                onClick={() => onGitInit(noGit.id)}
                className="h-6! px-2! text-sm!"
              >
                git init
              </Button>
            </>
          )}
          <span className="ml-auto flex shrink-0 items-center">
            <WorkMode
              conversation={conversation}
              providers={providers}
              roles={roles}
              disabled={disabled || running}
              open={workOpen}
              onOpen={setWorkOpen}
              pendingAnthill={pendingAnthill}
              onPendingAnthill={setPendingAnthill}
              onChange={onWorkMode}
              onEditRoles={onEditRoles}
            />
          </span>
        </div>
        <div className="composer-shadow rounded-composer bg-onyx-raised p-1 shadow-composer-card focus-within:shadow-composer-card-focus">
          <AttachmentStrip
            attachments={attachments}
            disabled={!canAttach}
            onRemove={(path) => {
              setAttachments((current) => removeAttachment(current, path));
              setAttachError(null);
            }}
          />
          {dropping && (
            <p data-testid="drop-hint" className="px-2 pt-2 text-sm text-secondary-foreground">
              Suelta para adjuntar
            </p>
          )}
          {attachError && (
            <p role="alert" data-testid="attachment-error" className="px-2 pt-2 text-sm text-warning">
              {attachError}
            </p>
          )}
          <label className="sr-only" htmlFor={inputId}>
            Mensaje para {agent}
          </label>
          <textarea
            id={inputId}
            ref={input}
            rows={1}
            // biome-ignore lint: el cuadro de escribir recibe el foco al abrir la conversación, que es lo que se pide.
            autoFocus={autoFocus}
            value={text}
            disabled={disabled}
            data-testid="composer-input"
            aria-controls={picker ? pickerId : undefined}
            aria-expanded={picker ? true : undefined}
            aria-activedescendant={picker && picker.items.length > 0 ? `${pickerId}-${picker.active}` : undefined}
            placeholder={
              locked
                ? "Esta conversación sigue en su terminal"
                : queued
                  ? "Este turno está en cola"
                  : running
                    ? `${agent} está trabajando: lo que escribas queda en cola`
                    : `Escribe a ${agent}`
            }
            onChange={(event) => {
              setText(event.target.value);
              recall.current = noRecall;
              const area = event.target;
              updatePicker(area.value, area.selectionStart, area.selectionEnd);
            }}
            onSelect={(event) => {
              const area = event.currentTarget;
              updatePicker(area.value, area.selectionStart, area.selectionEnd);
            }}
            onBlur={() => {
              if (pickerTrigger.current) closePicker();
            }}
            onKeyDown={(event) => {
              // Ctrl+Enter envía ahora, en caliente dentro del turno (`PP-10`); Enter a secas sigue
              // encolando. Solo manda si enviar ahora está ofrecido; si no, cae al Enter de siempre.
              if (
                steerOk &&
                event.ctrlKey &&
                !event.shiftKey &&
                !event.altKey &&
                !event.metaKey &&
                event.key === "Enter" &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                steerNow();
                return;
              }
              // Con el selector abierto, sus teclas van antes que todo lo demás; el foco no sale del campo.
              if (picker && !event.nativeEvent.isComposing) {
                const count = picker.items.length;
                const move = (step: number) => {
                  event.preventDefault();
                  if (count > 0) setPicker({ ...picker, active: (picker.active + step + count) % count });
                };
                if (event.key === "ArrowDown") return move(1);
                if (event.key === "ArrowUp") return move(-1);
                if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
                  event.preventDefault();
                  const item = picker.items[picker.active];
                  if (item) {
                    // Tab completa la fila («/nombre ») para escribir argumentos; Enter ejecuta las de
                    // control local, y el resto —también las RPC— se completa y se ejecuta al enviar.
                    const row = picker.trigger.char === "/" ? (item as SlashPickerRow) : null;
                    if (event.key === "Enter" && row && slashRowExecutesOnEnter(row)) {
                      const resolution = resolveComposerSlashAction(
                        "/" + row.name,
                        provider?.id ?? conversation.conversacion.agente,
                        mergeProviderCommands(provider?.comandos ?? [], conversation.comandos_proyecto ?? []),
                        slashExtras({
                          name: row.name,
                          source: "proveedor",
                          accion: row.accion ?? "control_local",
                          ruta_skill: row.ruta_skill ?? null,
                        }),
                      );
                      if (executeSlash(resolution)) return;
                    }
                    pickItem(item);
                  }
                  return;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closePicker();
                  return;
                }
              }
              // Con el método de entrada componiendo (acentos, chino…), las flechas son suyas.
              if (!event.nativeEvent.isComposing) {
                const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
                const area = event.currentTarget;
                // ↑ recorre lo enviado solo si el cursor está en la primera línea y no hay nada escrito
                // o ya se está recorriendo: así sigue moviendo el cursor dentro de un texto largo.
                if (
                  plain &&
                  event.key === "ArrowUp" &&
                  (text === "" || recall.current.index !== null) &&
                  caretOnFirstLine(text, area.selectionStart, area.selectionEnd)
                ) {
                  const step = recallOlder(loadHistory(), recall.current, text);
                  if (step) {
                    event.preventDefault();
                    recall.current = step.recall;
                    setText(step.text);
                  }
                }
                // ↓ vuelve hacia lo más reciente y, al pasar del último, a lo que se había escrito.
                if (
                  plain &&
                  event.key === "ArrowDown" &&
                  recall.current.index !== null &&
                  caretOnLastLine(text, area.selectionStart, area.selectionEnd)
                ) {
                  const step = recallNewer(loadHistory(), recall.current);
                  if (step) {
                    event.preventDefault();
                    recall.current = step.recall;
                    setText(step.text);
                  }
                }
              }
              // Shift+Tab en Claude y Tab en OpenCode cambian de preajuste o de agente: nunca suben de permisos.
              if (
                event.key === "Tab" &&
                !picker &&
                !event.nativeEvent.isComposing &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                const area = event.currentTarget;
                const selection = text.slice(area.selectionStart, area.selectionEnd);
                // Una selección de varias líneas es de quien indenta: ahí Tab no cambia nada.
                if (area.selectionStart === area.selectionEnd || !selection.includes("\n")) {
                  if (event.shiftKey && conversation.conversacion.agente === "claude") {
                    const next = nextClaudeShiftTabPreset(modos, current?.id ?? "");
                    if (next) {
                      event.preventDefault();
                      applyPreset(next, null);
                      return;
                    }
                  }
                  if (!event.shiftKey && (provider?.agentes_sesion.length ?? 0) > 0) {
                    const next = nextOpenCodeTabAgent(provider?.agentes_sesion ?? [], conversation.conversacion.agente_sesion);
                    const target = next ? presetForAgent(modos, next.id, lastWritable.current) : undefined;
                    if (next && target) {
                      event.preventDefault();
                      applyPreset(target, next.id);
                      return;
                    }
                  }
                }
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            className="block min-h-10 w-full resize-none rounded-md bg-transparent p-2 text-base leading-6 outline-none! placeholder:text-placeholder disabled:opacity-50"
          />
          {inShellMode(text) && (
            <p data-testid="shell-hint" className="px-2 pb-1 text-sm text-muted-foreground">
              Se ejecutará en la terminal del proyecto; no se envía a {agent}.
            </p>
          )}
          {armed && (
            <p data-testid="goal-armed-hint" className="px-2 pb-1 text-sm text-muted-foreground">
              Este mensaje será el objetivo: descríbelo de forma que se entienda sin la conversación.
            </p>
          )}
          {dictationError && (
            <p role="alert" data-testid="dictation-error" className="px-2 pb-1 text-sm text-warning">
              {dictationError}
            </p>
          )}
          <div className="flex items-center gap-1 p-0.5">
            <IconButton
              data-testid="add-files"
              label="Añadir archivos"
              disabled={!canAttach}
              onClick={() => {
                void pickFiles().then((paths) => {
                  if (paths.length > 0) void attach(paths);
                });
              }}
            >
              <IconPlus />
            </IconButton>
            <IconButton
              data-testid="dictate"
              label={dictationLabel(dictation)}
              disabled={disabled || locked || running || dictation === "transcribing"}
              onClick={() => {
                void handleDictate();
              }}
            >
              <IconMic />
            </IconButton>
            {isActive(dictation) && (
              <IconButton
                data-testid="dictate-cancel"
                label="Cancelar el dictado"
                disabled={disabled || locked}
                onClick={() => {
                  void handleDictateCancel();
                }}
              >
                <IconClose />
              </IconButton>
            )}
            {!isWorker && (
              <IconButton
                data-testid="goal-arm"
                label={goalLabel}
                aria-pressed={armed}
                disabled={!canUseGoals || blocked}
                onClick={() => {
                  if (goalRunning) onOpenGoal();
                  else setArmed((was) => !was);
                }}
              >
                <IconTarget />
              </IconButton>
            )}
            <AgentPicker
              open={agentOpen}
              onOpenChange={setAgentOpen}
              provider={provider}
              model={conversation.conversacion.modelo}
              effort={conversation.conversacion.esfuerzo}
              providers={providers}
              presets={presets}
              favorites={favorites}
              fallback={fallback}
              disabled={disabled || running}
              onPick={onPick}
              onFavorite={onFavorite}
              onSavePreset={onSavePreset}
              onRemovePreset={onRemovePreset}
              onRefresh={onRefresh}
              onMultiRun={isWorker ? undefined : multiRun}
            />
            <UsageMeter
              uso={conversation.conversacion.uso}
              ultimo={lastUsage}
              agente={agent}
              sinDatos={provider?.id === "agy"}
            />
            <ModePicker
              open={modeOpen}
              onOpenChange={setModeOpen}
              conversation={conversation}
              provider={provider}
              disabled={disabled}
              lastWritable={lastWritable.current}
              onPreset={applyPreset}
            />
            {running ? (
              <>
                <IconButton
                  data-testid="stop"
                  label="Detener"
                  disabled={disabled}
                  onClick={onStop}
                  className="bg-secondary"
                >
                  <IconStop className="text-error" />
                </IconButton>
                {/* Enviar ahora, junto a encolar (`PP-10`): inyecta en el turno en curso. */}
                {steerOk && (
                  <Button
                    variant="secondary"
                    data-testid="steer-message-button"
                    disabled={blocked || !text.trim() || attachments.length > 0}
                    onClick={steerNow}
                  >
                    Enviar ahora
                  </Button>
                )}
                {/* Con algo escrito, a la derecha de detener, el botón que lo pone en cola. */}
                {hasContent && (
                  <button
                    type="submit"
                    aria-label={inShellMode(text) ? "Ejecutar en la terminal" : "Poner en cola"}
                    data-testid="queue"
                    disabled={blocked}
                    className={`send-button flex size-7 shrink-0 cursor-default items-center justify-center rounded-full bg-primary text-primary-foreground shadow-send enabled:hover:bg-primary-hover ${
                      blocked ? "disabled:opacity-50" : ""
                    }`}
                  >
                    <IconArrowForward />
                  </button>
                )}
              </>
            ) : (
              <button
                type="submit"
                aria-label={inShellMode(text) ? "Ejecutar en la terminal" : "Enviar"}
                data-testid="send"
                data-empty={!hasContent || undefined}
                disabled={blocked || !hasContent}
                className={`send-button flex size-7 shrink-0 cursor-default items-center justify-center rounded-full shadow-send ${
                  hasContent ? "bg-primary text-primary-foreground enabled:hover:bg-primary-hover" : "bg-foreground text-background"
                } ${blocked ? "disabled:opacity-50" : ""}`}
              >
                {hasContent ? <IconArrowForward /> : <IconMic />}
              </button>
            )}
          </div>
          {current && !current.barrera && provider?.tarjetas && mode !== "acceso_total" && (
            <p data-testid="mode-warning" className="px-2 pt-1 pb-1 text-sm text-warning">
              {current.descripcion}
            </p>
          )}
        </div>
        {picker && (
          <InlinePicker
            anchorRef={frame}
            id={pickerId}
            label={
              picker.trigger.char === "/"
                ? "Comandos"
                : picker.trigger.char === "#"
                  ? "Snippets"
                  : picker.trigger.char === "$"
                    ? "Skills"
                    : "Archivos"
            }
            items={picker.items}
            active={picker.active}
            onActive={(index) => setPicker((old) => (old ? { ...old, active: index } : old))}
            onPick={pickItem}
            emptyText={
              picker.trigger.char === "/"
                ? "Ningún comando con ese nombre. Créalos en Ajustes → Comandos."
                : picker.trigger.char === "#"
                  ? "Ningún snippet con ese nombre."
                  : picker.trigger.char === "$"
                    ? "Ninguna skill con ese nombre."
                    : "Ningún archivo coincide"
            }
            loading={picker.loading}
          />
        )}
      </form>
    </div>
  );
}
