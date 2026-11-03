import { useLayoutEffect, useRef, useState } from "react";
import { AgentPicker } from "./AgentPicker";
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
  onSend: (text: string) => void;
  onStop: () => void;
  onMode: (mode: ModoPermisos) => void;
  onAddRoot: () => void;
  onRemoveRoot: (root: string) => void;
  onGitInit: (root: string) => void;
  onRepoConfig: (load: boolean) => void;
  onWorkMode: (forma: FormaTrabajo, trabajadores: string[]) => void;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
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

  const submit = () => {
    if (disabled || running || locked || !text.trim()) return;
    onSend(text);
    setText("");
  };

  return (
    <div className="mx-auto w-full max-w-[760px] px-6 pb-5">
      <form
        className="rounded-[16px] border border-line-strong bg-surface focus-within:border-ink-faint"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="sr-only" htmlFor="composer">
          Mensaje para {agent}
        </label>
        <textarea
          id="composer"
          ref={input}
          rows={1}
          autoFocus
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
              disabled={disabled || locked || !text.trim()}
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
