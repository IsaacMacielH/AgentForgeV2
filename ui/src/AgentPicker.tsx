// Agente y modelo (inventory.md, 6, «Modelo»): una píldora en la fila del compositor que abre, hacia arriba,
// un panel de vidrio con buscador, presets, proveedores y sus modelos, y debajo el esfuerzo, los límites y el
// preset. Elegir un modelo con niveles de esfuerzo deja el panel abierto, con el foco en ellos (H10-20).
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { ModeloReserva } from "./generated/ModeloReserva";
import { IconCheck, IconChevronUp, IconClose, IconGroup, IconRefresh, IconStar, IconStarFilled } from "./icons";
import {
  AUTO_EFFORT,
  autoEffortHint,
  DEFAULT_MODEL,
  effortLabel,
  effortLevels,
  isFallback,
  keptEffort,
  limitsLine,
  modelName,
  originLabel,
  type PickerRow,
  pickerRows,
  providerNotice,
  stateLabel,
} from "./picker";
import { Button } from "./ui/Button";
import { inputClass } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Popover } from "./ui/Popover";
import { Segmented } from "./ui/Segmented";
import { Tooltip } from "./ui/Tooltip";
import { canAct, shortcutLabel, useShortcut } from "./shortcuts";

const ROW_HEIGHT = 32;
const LIST_HEIGHT = 320;

/** Una fila que se puede elegir, como las entradas de menú: radio 7 y el resaltado al pasar el ratón. */
const choice =
  "group/row flex h-full items-center gap-2 rounded-(--nux-radius-menu-item) pr-1 text-secondary-foreground hover:bg-secondary hover:text-foreground";

function ProviderIcon({ provider }: { provider: ProviderInfo }) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: provider.color }}
      className="flex size-4 shrink-0 items-center justify-center rounded-sm text-xs font-medium text-primary-foreground"
    >
      {provider.letra}
    </span>
  );
}

export function AgentPicker({
  provider,
  model,
  effort,
  providers,
  presets,
  favorites,
  fallback = null,
  disabled,
  onPick,
  onFavorite,
  onSavePreset,
  onRemovePreset,
  onRefresh,
  onMultiRun,
  open: controlledOpen,
  onOpenChange,
}: {
  provider: ProviderInfo | undefined;
  model: string | null;
  effort: string | null;
  providers: ProviderInfo[];
  presets: Preset[];
  favorites: string[];
  /** El modelo de reserva guardado, para señalarlo en la lista. */
  fallback?: ModeloReserva | null;
  disabled: boolean;
  onPick: (agent: string, model: string | null, effort: string | null) => void;
  onFavorite: (agent: string, model: string, favorite: boolean) => void;
  onSavePreset: (name: string) => void;
  onRemovePreset: (preset: string) => void;
  onRefresh: () => void;
  /** Abre el lanzador de multi-runs. Sin valor, no se ofrece: un worker no lanza multi-runs. */
  onMultiRun?: () => void;
  /** El panel abierto desde fuera (p. ej. `/model` en el compositor); sin valor, manda su botón. */
  open?: boolean;
  /** Avisa de cada apertura y cierre, si el panel lo gobierna quien lo abre. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [query, setQuery] = useState("");
  const [presetName, setPresetName] = useState("");
  // Lo recién elegido, hasta que el núcleo lo confirme: el esfuerzo es el de ese modelo, no el de antes.
  const [picked, setPicked] = useState<{ provider: ProviderInfo; model: string | null } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const effortGroup = useRef<HTMLDivElement>(null);
  useShortcut("model-picker", () => {
    if (!canAct(trigger.current)) return false;
    setOpen(true);
  });
  const list = useRef<HTMLDivElement>(null);

  const rows = useMemo(
    () => pickerRows(providers, presets, favorites, query),
    [providers, presets, favorites, query],
  );
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 360, height: LIST_HEIGHT },
  });

  const close = () => {
    setOpen(false);
    setQuery("");
    setPicked(null);
  };

  const pick = (agent: string, chosen: string | null) => {
    const target = providers.find((known) => known.id === agent);
    onPick(agent, chosen, keptEffort(target, chosen, effort));
    if (target && effortLevels(target, chosen).length > 0) {
      setPicked({ provider: target, model: chosen });
      requestAnimationFrame(() =>
        effortGroup.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus(),
      );
      return;
    }
    close();
    trigger.current?.focus();
  };

  const shown = picked ?? (provider ? { provider, model } : null);
  const levels = shown ? effortLevels(shown.provider, shown.model) : [];

  const renderRow = (row: PickerRow) => {
    switch (row.kind) {
      case "section":
        return <span className="flex h-full items-end px-2 pb-1.5 text-sm text-muted-foreground">{row.label}</span>;
      case "preset":
        return (
          <div className={`${choice} pl-2`}>
            <button
              type="button"
              data-testid="preset-row"
              data-name={row.preset.nombre}
              className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-left"
              onClick={() => pick(row.preset.proveedor, row.preset.modelo)}
            >
              <ProviderIcon provider={row.provider} />
              <span className="truncate">{row.preset.nombre}</span>
              <span className="ml-auto truncate text-sm text-muted-foreground">
                {row.provider.nombre} · {modelName(row.provider, row.preset.modelo)}
              </span>
            </button>
            <IconButton
              label={`Borrar el preset ${row.preset.nombre}`}
              data-testid="preset-remove"
              size={20}
              tone="muted"
              tooltip={false}
              onClick={() => onRemovePreset(row.preset.id)}
            >
              <IconClose size={14} />
            </IconButton>
          </div>
        );
      case "provider":
        return (
          <div
            data-testid="provider-row"
            data-provider={row.provider.id}
            className="flex h-full items-center gap-2 px-2 text-foreground"
          >
            <ProviderIcon provider={row.provider} />
            <span className="truncate font-medium">{row.provider.nombre}</span>
            {row.provider.ejecuta_en && (
              <span data-testid="provider-where" className="shrink-0 text-sm text-muted-foreground">
                {row.provider.ejecuta_en}
              </span>
            )}
            <span
              data-testid="provider-state"
              className={`ml-auto shrink-0 text-sm ${row.provider.tarjetas ? "text-muted-foreground" : "text-warning"}`}
            >
              {stateLabel(row.provider)}
            </span>
          </div>
        );
      case "model": {
        const id = row.model?.id ?? null;
        const selected = shown?.provider.id === row.provider.id && shown.model === id;
        return (
          <div className={`${choice} pl-8`}>
            <button
              type="button"
              data-testid="model-row"
              data-provider={row.provider.id}
              data-model={id ?? ""}
              aria-current={selected}
              className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-left"
              onClick={() => pick(row.provider.id, id)}
            >
              <span className="truncate">{row.model?.nombre ?? DEFAULT_MODEL}</span>
              {isFallback(fallback, row.provider.id, id) && (
                <span className="shrink-0 text-sm text-muted-foreground" data-testid="fallback-badge">
                  Reserva
                </span>
              )}
              {selected && effort && levels.includes(effort) && (
                <span className="shrink-0 text-muted-foreground">{effortLabel(effort)}</span>
              )}
              {selected && <IconCheck className="ml-auto shrink-0 text-foreground" />}
            </button>
            {row.model && (
              <IconButton
                label={
                  row.favorite
                    ? `Quitar ${row.model.nombre} de favoritos`
                    : `Marcar ${row.model.nombre} como favorito`
                }
                aria-pressed={row.favorite}
                data-testid="model-favorite"
                size={20}
                tone="muted"
                tooltip={false}
                className={
                  row.favorite ? "text-warning!" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                }
                onClick={() => {
                  if (row.model) onFavorite(row.provider.id, row.model.id, !row.favorite);
                }}
              >
                {row.favorite ? <IconStarFilled size={14} /> : <IconStar size={14} />}
              </IconButton>
            )}
          </div>
        );
      }
    }
  };

  const notice = providerNotice(provider);
  const savePreset = () => {
    if (!presetName.trim()) return;
    onSavePreset(presetName.trim());
    setPresetName("");
  };

  return (
    <>
      <Tooltip content={limitsLine(provider) ?? "Agente y modelo"} shortcut={shortcutLabel("model-picker")}>
        <button
          ref={trigger}
          type="button"
          data-testid="agent-picker"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Agente y modelo: ${provider?.nombre ?? "sin proveedor"}${model ? `, ${modelName(provider, model)}` : ""}${effort ? `, esfuerzo ${effortLabel(effort)}` : ""}`}
          disabled={disabled}
          onClick={() => (open ? close() : setOpen(true))}
          className="inline-flex h-7 max-w-[280px] min-w-0 cursor-default items-center gap-1.5 rounded-full px-2 text-sm text-foreground enabled:hover:bg-secondary focus-visible:bg-secondary aria-expanded:bg-secondary disabled:cursor-not-allowed disabled:opacity-50"
        >
          {provider && <ProviderIcon provider={provider} />}
          <span className="truncate font-medium" data-testid="agent-name">
            {provider?.nombre ?? "Sin proveedor"}
          </span>
          {model && (
            <span className="truncate text-secondary-foreground" data-testid="agent-model">
              {modelName(provider, model)}
            </span>
          )}
          {effort && (
            <span className="shrink-0 text-muted-foreground" data-testid="agent-effort">
              {effortLabel(effort)}
            </span>
          )}
          <IconChevronUp className="shrink-0 text-secondary-foreground" />
        </button>
      </Tooltip>

      {open && (
        <Popover
          label="Agente y modelo"
          testId="agent-panel"
          anchorRef={trigger}
          side="top"
          width={Math.min(440, window.innerWidth - 48)}
          onClose={close}
        >
          {/* biome-ignore lint: Intro en sus campos no debe enviar el mensaje del compositor. */}
          <div
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
            }}
          >
            {onMultiRun && (
              <div className="h-8 px-1 pt-1 text-compact">
                <button
                  type="button"
                  data-testid="open-multirun"
                  className={`${choice} w-full cursor-default pl-2 text-left`}
                  onClick={() => {
                    close();
                    trigger.current?.focus();
                    onMultiRun();
                  }}
                >
                  <IconGroup className="shrink-0" />
                  <span className="truncate">Ejecutar en varios agentes…</span>
                </button>
              </div>
            )}
            <div className="p-2">
              <label className="sr-only" htmlFor="agent-search">
                Buscar agente o modelo
              </label>
              <input
                id="agent-search"
                data-autofocus
                data-testid="agent-search"
                value={query}
                placeholder="Buscar agente o modelo"
                onChange={(event) => setQuery(event.target.value)}
                className={inputClass}
              />
            </div>
            <div
              ref={list}
              data-testid="agent-list"
              className="overflow-y-auto overscroll-contain px-1 text-compact [scrollbar-width:none]"
              style={{ maxHeight: LIST_HEIGHT }}
            >
              {rows.length === 0 ? (
                <p className="px-2 py-2 text-muted-foreground">Nada coincide con esa búsqueda.</p>
              ) : (
                <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((item) => (
                    <div
                      key={item.key}
                      className="absolute top-0 left-0 w-full"
                      style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                    >
                      {renderRow(rows[item.index])}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-1 space-y-2 border-t border-border p-3 text-sm text-secondary-foreground">
              {shown && levels.length > 0 && (
                <div ref={effortGroup} data-testid="effort" className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 text-foreground">Esfuerzo</span>
                    <Segmented
                      label="Esfuerzo"
                      optionTestId="effort"
                      value={effort !== null && levels.includes(effort) ? effort : AUTO_EFFORT}
                      onChange={(value) =>
                        onPick(shown.provider.id, shown.model, value === AUTO_EFFORT ? null : value)
                      }
                      options={[
                        { value: AUTO_EFFORT, label: "Auto" },
                        ...levels.map((level) => ({ value: level, label: effortLabel(level) })),
                      ]}
                    />
                  </div>
                  <p data-testid="effort-hint">{autoEffortHint(shown.provider, shown.model)}</p>
                </div>
              )}
              {notice && <p data-testid="agent-notice">{notice}</p>}
              <p data-testid="agent-limits">{limitsLine(provider)}</p>
              {provider && <p data-testid="agent-origin">{originLabel(provider.origen_modelos)}</p>}
              <div className="flex items-center gap-1">
                <label className="sr-only" htmlFor="preset-name">
                  Nombre del preset
                </label>
                <input
                  id="preset-name"
                  data-testid="preset-name"
                  value={presetName}
                  placeholder="Guardar lo elegido como preset"
                  onChange={(event) => setPresetName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      savePreset();
                    }
                  }}
                  className={`${inputClass} flex-1`}
                />
                <Button variant="ghost" data-testid="preset-save" disabled={!presetName.trim()} onClick={savePreset}>
                  Guardar
                </Button>
                <IconButton label="Comprobar de nuevo" data-testid="providers-refresh" onClick={onRefresh}>
                  <IconRefresh />
                </IconButton>
              </div>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
