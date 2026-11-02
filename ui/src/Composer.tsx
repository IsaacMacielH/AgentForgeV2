import { useLayoutEffect, useRef, useState } from "react";
import { AgentPicker } from "./AgentPicker";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Raiz } from "./generated/Raiz";
import { MODES, modeLabel } from "./permissions";
import { isBusy } from "./store";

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
    <span data-testid="root-chip" className="flex max-w-full min-w-0 items-center gap-2">
      <span className="truncate font-mono text-[12px]" title={root.ruta}>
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
        <div className="flex items-start justify-between gap-3 border-t border-line px-4 py-1.5 text-xs text-ink-soft">
          <div data-testid="roots" className="flex min-w-0 flex-col gap-1">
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
            <span>Directo</span>
          </div>
        </div>
      </form>
    </div>
  );
}
