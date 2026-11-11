import { getCurrentWebview } from "@tauri-apps/api/webview";
import { type ClipboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AgentPicker } from "./AgentPicker";
import { AttachmentStrip } from "./AttachmentStrip";
import { addAttachments, type Attachment, inside, pastedImages, removeAttachment } from "./attachments";
import { inspectAttachment, pasteAttachment, pickFiles } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Equipo } from "./generated/Equipo";
import type { FormaTrabajo } from "./generated/FormaTrabajo";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Raiz } from "./generated/Raiz";
import type { Rol } from "./generated/Rol";
import { MODES, modeLabel } from "./permissions";
import { isBusy } from "./store";
import { IconArrowUp, IconChevron, IconLock, IconPlus } from "./icons";
import { teamRows, workModeLabel } from "./roles";
import { TeamPicker } from "./Team";

const smallButton = "shrink-0 text-ink-soft underline hover:text-ink disabled:opacity-50";

function RootChip({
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
    // Con poco ancho, lo que sigue a la ruta baja de línea en vez de montarse sobre lo de al lado.
    <span data-testid="root-chip" className="flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="min-w-0 max-w-full truncate font-mono text-[12px]" title={root.ruta}>
        {root.ruta}
      </span>
      {!root.es_git && (
        <>
          <span data-testid="root-no-git" className="shrink-0 text-ink-faint">
            sin Git, sin diff verificado
          </span>
          <button
            type="button"
            data-testid="root-git-init"
            disabled={disabled}
            onClick={onGitInit}
            className={smallButton}
          >
            git init
          </button>
        </>
      )}
      {first && root.estado_config === "rechazada" && (
        <button
          type="button"
          data-testid="config-load-later"
          disabled={disabled}
          onClick={() => onRepoConfig(true)}
          className={smallButton}
        >
          Cargar su configuración
        </button>
      )}
      {first && root.estado_config === "cargada" && (
        <button
          type="button"
          data-testid="config-unload"
          disabled={disabled}
          onClick={() => onRepoConfig(false)}
          className={smallButton}
        >
          Dejar de cargar su configuración
        </button>
      )}
      {!first && (
        <button
          type="button"
          aria-label={`Quitar ${root.ruta}`}
          title={locked ? "Las carpetas se cambian entre turnos" : `Quitar ${root.ruta}`}
          data-testid="root-remove"
          disabled={disabled || locked}
          onClick={onRemove}
          className="shrink-0 text-ink-soft hover:text-ink disabled:opacity-50"
        >
          ×
        </button>
      )}
    </span>
  );
}

/** Directo u Orquestar, con su equipo: qué roles trabajan y con qué modelos. */
function WorkMode({
  conversation,
  providers,
  roles,
  disabled,
  onChange,
  onEditRoles,
}: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  roles: Rol[];
  disabled: boolean;
  onChange: (forma: FormaTrabajo, equipo: Equipo) => void;
  onEditRoles: () => void;
}) {
  const [open, setOpen] = useState(false);
  const forma = conversation.conversacion.forma_trabajo;
  const team = conversation.conversacion.equipo;
  const rows = teamRows(roles, team, providers);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={panel} className="relative shrink-0">
      <button
        type="button"
        data-testid="work-mode"
        data-forma={forma}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        title="Directo: la CLI trabaja sola. Orquestar: reparte el trabajo entre otras."
        onClick={() => setOpen(!open)}
        className={`${smallButton} no-underline`}
      >
        {workModeLabel(forma === "orquestar", rows)} <span aria-hidden>▾</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Forma de trabajo"
          data-testid="work-mode-panel"
          className="absolute right-0 bottom-full z-20 mb-2 max-h-[70vh] w-80 overflow-y-auto rounded-card border border-line-strong bg-surface p-3 text-[13px] text-ink shadow-lg"
        >
          <fieldset className="space-y-1.5">
            <legend className="sr-only">Forma de trabajo</legend>
            {(
              [
                ["directo", "Directo", "La CLI trabaja sola en esta conversación."],
                ["orquestar", "Orquestar", "Reparte tareas entre workers y recibe sus resultados."],
              ] as const
            ).map(([value, label, description]) => (
              <label key={value} className="flex cursor-pointer gap-2">
                <input
                  type="radio"
                  name="forma"
                  data-testid={`work-mode-${value}`}
                  checked={forma === value}
                  onChange={() => onChange(value, team)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="block text-[12px] text-ink-soft">{description}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {forma === "orquestar" && (
            <TeamPicker
              rows={rows}
              team={team}
              onChange={(next) => onChange("orquestar", next)}
              onEditRoles={() => {
                setOpen(false);
                onEditRoles();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

export function Composer({
  conversation,
  locked,
  provider,
  providers,
  presets,
  favorites,
  onPick,
  onFavorite,
  onSavePreset,
  onRemovePreset,
  onRefresh,
  disabled,
  onSend,
  onStop,
  onMode,
  onAddRoot,
  onRemoveRoot,
  onGitInit,
  onRepoConfig,
  onWorkMode,
  roles,
  onEditRoles,
  autoFocus = true,
}: {
  conversation: ConversationInfo;
  /** Su TUI está abierta: no se puede escribir aquí. */
  locked: boolean;
  provider: ProviderInfo | undefined;
  providers: ProviderInfo[];
  presets: Preset[];
  favorites: string[];
  onPick: (agent: string, model: string | null) => void;
  onFavorite: (agent: string, model: string, favorite: boolean) => void;
  onSavePreset: (name: string) => void;
  onRemovePreset: (preset: string) => void;
  onRefresh: () => void;
  disabled: boolean;
  /** Envía el mensaje. Resuelve `false` si el núcleo lo rechazó: entonces se recupera lo escrito. */
  onSend: (text: string, attachments: string[]) => Promise<boolean>;
  onStop: () => void;
  onMode: (mode: ModoPermisos) => void;
  onAddRoot: () => void;
  onRemoveRoot: (root: string) => void;
  onGitInit: (root: string) => void;
  onRepoConfig: (load: boolean) => void;
  onWorkMode: (forma: FormaTrabajo, equipo: Equipo) => void;
  /** Los roles de worker, para el equipo de Orquestar. */
  roles: Rol[];
  /** Abre Ajustes en sus roles. */
  onEditRoles: () => void;
  /** Toma el foco al aparecer. Con varios chats a la vez, solo el activo. */
  autoFocus?: boolean;
}) {
  const inputId = useId();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const running = isBusy(conversation.turn);
  const queued = conversation.turn.state === "queued";
  const mode = conversation.conversacion.modo_permisos;
  const roots = conversation.conversacion.raices;
  const agent = provider?.nombre ?? "la CLI";
  // Solo los modos que tiene esta CLI, con lo que hacen de verdad en ella.
  const modes = provider?.modos ?? [];
  const current = modes.find((entry) => entry.modo === mode);

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  });

  const canAttach = !disabled && !running && !locked;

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

  const hasContent = !!text.trim() || attachments.length > 0;
  const submit = () => {
    if (disabled || running || locked || !hasContent) return;
    const sentText = text;
    const sent = attachments;
    setText("");
    setAttachments([]);
    setAttachError(null);
    void onSend(
      sentText,
      sent.map((attachment) => attachment.ruta),
    ).then((ok) => {
      if (ok) return;
      setText((current) => current || sentText);
      setAttachments((current) => (current.length > 0 ? current : sent));
    });
  };

  return (
    <div ref={root} className="mx-auto w-full max-w-[816px] px-6 pb-5">
      {/* Un marco con la franja de carpetas, y dentro la tarjeta donde se escribe. */}
      <form
        data-testid="composer"
        data-dropping={dropping || undefined}
        className={`rounded-[21px] bg-frame shadow-[inset_0_1px_2px_rgb(0_0_0/0.275),0_0_0_4px_var(--color-frame),0_0_0_5px_rgb(255_255_255/0.065),0_18px_40px_-12px_rgb(0_0_0/0.36)] ${
          dropping ? "ring-2 ring-primary/60" : ""
        }`}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onPaste={paste}
      >
        <div className="rounded-[20px] bg-composer shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_rgb(255_255_255/0.075),0_3px_10px_-2px_rgb(0_0_0/0.275)] transition-shadow focus-within:shadow-[inset_0_1px_0_rgb(255_255_255/0.11),0_0_0_1px_rgb(255_255_255/0.106),0_6px_16px_-3px_rgb(0_0_0/0.325)]">
          <AttachmentStrip
            attachments={attachments}
            disabled={!canAttach}
            onRemove={(path) => {
              setAttachments((current) => removeAttachment(current, path));
              setAttachError(null);
            }}
          />
          {dropping && (
            <p data-testid="drop-hint" className="px-4 pt-2 text-xs text-ink-soft">
              Suelta para adjuntar
            </p>
          )}
          {attachError && (
            <p role="alert" data-testid="attachment-error" className="px-4 pt-2 text-xs text-attention">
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
            placeholder={
              locked ? "Esta conversación sigue en su terminal" : queued ? "Este turno está en cola" : running ? `${agent} está trabajando` : `Escribe a ${agent}`
            }
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            className="block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[14px] leading-6 outline-none! placeholder:text-placeholder disabled:opacity-50"
          />
          <div className="flex items-center gap-1 px-1.5 pt-0.5 pb-1.5">
            <button
              type="button"
              data-testid="add-files"
              aria-label="Añadir archivos"
              disabled={!canAttach}
              title="Añadir archivos. También puedes arrastrarlos sobre el chat, o pegar una imagen con Ctrl + V"
              onClick={() => {
                void pickFiles().then((paths) => {
                  if (paths.length > 0) void attach(paths);
                });
              }}
              className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-50"
            >
              <IconPlus />
            </button>
            <AgentPicker
              provider={provider}
              model={conversation.conversacion.modelo}
              providers={providers}
              presets={presets}
              favorites={favorites}
              disabled={disabled || running}
              onPick={onPick}
              onFavorite={onFavorite}
              onSavePreset={onSavePreset}
              onRemovePreset={onRemovePreset}
              onRefresh={onRefresh}
            />
            <label className="sr-only" htmlFor="mode">
              Modo de permisos
            </label>
            {/* Se ve la etiqueta del modo con su chevron; encima, transparente, el `select` que la cambia. */}
            <span className="relative ml-auto flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[13px] text-ink-soft hover:bg-hover hover:text-ink has-[select:disabled]:opacity-50 has-[select:focus-visible]:outline-2 has-[select:focus-visible]:outline-offset-2 has-[select:focus-visible]:outline-attention">
              <IconLock />
              {modes.length > 0 ? modeLabel(mode) : MODES.find((m) => m.value === mode)?.label}
              <IconChevron className="size-3 -rotate-90" />
              <select
                id="mode"
                data-testid="mode-select"
                value={mode}
                disabled={disabled}
                title={current?.descripcion ?? MODES.find((m) => m.value === mode)?.description}
                onChange={(event) => onMode(event.target.value as ModoPermisos)}
                className="absolute inset-0 cursor-pointer appearance-none opacity-0 disabled:cursor-default"
              >
                {modes.length > 0
                  ? modes.map((entry) => (
                      <option key={entry.modo} value={entry.modo}>
                        {modeLabel(entry.modo)}
                      </option>
                    ))
                  : MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
              </select>
            </span>
            {running ? (
              <button
                type="button"
                aria-label="Detener"
                data-testid="stop"
                disabled={disabled}
                onClick={onStop}
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary hover:bg-hover disabled:opacity-50"
              >
                <span aria-hidden className="size-2.5 rounded-[3px] bg-removed" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label="Enviar"
                data-testid="send"
                disabled={disabled || locked || !hasContent}
                className={`flex size-8 shrink-0 items-center justify-center rounded-full disabled:opacity-30 ${
                  hasContent ? "bg-primary text-white" : "bg-ink text-canvas"
                }`}
              >
                <IconArrowUp />
              </button>
            )}
          </div>
          {current && !current.barrera && provider?.tarjetas && mode !== "acceso_total" && (
            <p data-testid="mode-warning" className="px-3.5 pb-2 text-xs text-attention">
              {current.descripcion}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3.5 pt-2 pb-1.5 text-xs text-ink-faint">
          <div data-testid="roots" className="flex min-w-0 flex-1 flex-col gap-1">
            {roots.map((root, index) => (
              <RootChip
                key={root.id}
                root={root}
                first={index === 0}
                disabled={disabled}
                locked={running}
                onRemove={() => onRemoveRoot(root.id)}
                onGitInit={() => onGitInit(root.id)}
                onRepoConfig={onRepoConfig}
              />
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              data-testid="add-root"
              disabled={disabled || running}
              onClick={onAddRoot}
              className={smallButton}
            >
              Añadir carpeta
            </button>
            <WorkMode
              conversation={conversation}
              providers={providers}
              roles={roles}
              disabled={disabled || running}
              onChange={onWorkMode}
              onEditRoles={onEditRoles}
            />
          </div>
        </div>
      </form>
    </div>
  );
}
