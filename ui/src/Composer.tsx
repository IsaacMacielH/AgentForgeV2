import { getCurrentWebview } from "@tauri-apps/api/webview";
import { type ClipboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AgentPicker } from "./AgentPicker";
import { AttachmentStrip } from "./AttachmentStrip";
import { addAttachments, type Attachment, inside, pastedImages, removeAttachment } from "./attachments";
import { inspectAttachment, pasteAttachment, pickFiles } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { FormaTrabajo } from "./generated/FormaTrabajo";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Raiz } from "./generated/Raiz";
import { MODES, modeLabel } from "./permissions";
import { isBusy } from "./store";
import { canWork, toggleWorker, workerChoices } from "./tasks";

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

/** Directo u Orquestar, con las CLIs que pueden trabajar. */
function WorkMode({
  conversation,
  providers,
  disabled,
  onChange,
}: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  disabled: boolean;
  onChange: (forma: FormaTrabajo, trabajadores: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const forma = conversation.conversacion.forma_trabajo;
  const chosen = conversation.conversacion.trabajadores;
  const choices = workerChoices(providers);
  const all = choices.map((provider) => provider.id);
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
        {forma === "orquestar" ? "Orquestar" : "Directo"} <span aria-hidden>▾</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Forma de trabajo"
          data-testid="work-mode-panel"
          className="absolute right-0 bottom-full z-20 mb-2 w-72 rounded-card border border-line-strong bg-surface p-3 text-[13px] text-ink shadow-lg"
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
                  onChange={() => onChange(value, chosen)}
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
            <fieldset className="mt-3 border-t border-line pt-2">
              <legend className="text-[12px] text-ink-soft">Pueden trabajar</legend>
              {choices.map((provider) => (
                <label key={provider.id} className="flex cursor-pointer items-center gap-2 py-0.5">
                  <input
                    type="checkbox"
                    data-testid="worker-option"
                    data-agent={provider.id}
                    checked={canWork(chosen, provider.id)}
                    onChange={() => onChange("orquestar", toggleWorker(chosen, all, provider.id))}
                  />
                  {provider.nombre}
                </label>
              ))}
            </fieldset>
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
  onWorkMode: (forma: FormaTrabajo, trabajadores: string[]) => void;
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
    <div ref={root} className="mx-auto w-full max-w-[760px] px-6 pb-5">
      <form
        data-testid="composer"
        data-dropping={dropping || undefined}
        className={`rounded-[16px] border bg-surface focus-within:border-ink-faint ${
          dropping ? "border-ink ring-2 ring-ink/30" : "border-line-strong"
        }`}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onPaste={paste}
      >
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
          className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[15px] outline-none! placeholder:text-ink-faint disabled:opacity-50"
        />
        <div className="flex items-center gap-3 px-3 pb-2">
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
          <select
            id="mode"
            data-testid="mode-select"
            value={mode}
            disabled={disabled}
            title={current?.descripcion ?? MODES.find((m) => m.value === mode)?.description}
            onChange={(event) => onMode(event.target.value as ModoPermisos)}
            className="ml-auto rounded-control bg-transparent px-1 py-1 text-xs text-ink-soft hover:bg-hover"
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
          {running ? (
            <button
              type="button"
              aria-label="Detener"
              data-testid="stop"
              disabled={disabled}
              onClick={onStop}
              className="flex size-8 items-center justify-center rounded-full bg-ink text-sidebar disabled:opacity-50"
            >
              <span aria-hidden className="size-2.5 rounded-[2px] bg-sidebar" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Enviar"
              data-testid="send"
              disabled={disabled || locked || !hasContent}
              className="flex size-8 items-center justify-center rounded-full bg-ink text-sidebar disabled:opacity-30"
            >
              <span aria-hidden>↑</span>
            </button>
          )}
        </div>
        {current && !current.barrera && provider?.tarjetas && mode !== "acceso_total" && (
          <p data-testid="mode-warning" className="px-4 pb-1.5 text-xs text-attention">
            {current.descripcion}
          </p>
        )}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-line px-4 py-1.5 text-xs text-ink-soft">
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
              data-testid="add-files"
              disabled={!canAttach}
              title="También puedes arrastrarlos sobre el chat, o pegar una imagen con Ctrl + V"
              onClick={() => {
                void pickFiles().then((paths) => {
                  if (paths.length > 0) void attach(paths);
                });
              }}
              className={smallButton}
            >
              Añadir archivos
            </button>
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
              disabled={disabled || running}
              onChange={onWorkMode}
            />
          </div>
        </div>
      </form>
    </div>
  );
}
