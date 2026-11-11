import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import {
  DEFAULT_MODEL,
  limitsLine,
  modelName,
  originLabel,
  type PickerRow,
  pickerRows,
  providerNotice,
  stateLabel,
} from "./picker";

const ROW_HEIGHT = 32;
const LIST_HEIGHT = 320;

function ProviderIcon({ provider }: { provider: ProviderInfo }) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: provider.color }}
      className="flex size-5 shrink-0 items-center justify-center rounded-md text-xs font-medium text-primary-foreground"
    >
      {provider.letra}
    </span>
  );
}

export function AgentPicker({
  provider,
  model,
  providers,
  presets,
  favorites,
  disabled,
  onPick,
  onFavorite,
  onSavePreset,
  onRemovePreset,
  onRefresh,
}: {
  provider: ProviderInfo | undefined;
  model: string | null;
  providers: ProviderInfo[];
  presets: Preset[];
  favorites: string[];
  disabled: boolean;
  onPick: (agent: string, model: string | null) => void;
  onFavorite: (agent: string, model: string, favorite: boolean) => void;
  onSavePreset: (name: string) => void;
  onRemovePreset: (preset: string) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [presetName, setPresetName] = useState("");
  const root = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pick = (agent: string, chosen: string | null) => {
    onPick(agent, chosen);
    setOpen(false);
    setQuery("");
  };

  const renderRow = (row: PickerRow) => {
    switch (row.kind) {
      case "section":
        return <span className="px-3 text-sm text-muted-foreground">{row.label}</span>;
      case "preset":
        return (
          <div className="group flex h-full items-center gap-2 rounded-lg px-3 hover:bg-secondary">
            <button
              type="button"
              data-testid="preset-row"
              data-name={row.preset.nombre}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              onClick={() => pick(row.preset.proveedor, row.preset.modelo)}
            >
              <ProviderIcon provider={row.provider} />
              <span className="truncate font-medium">{row.preset.nombre}</span>
              <span className="ml-auto truncate text-sm text-secondary-foreground">
                {row.provider.nombre} · {modelName(row.provider, row.preset.modelo)}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Borrar el preset ${row.preset.nombre}`}
              data-testid="preset-remove"
              className="shrink-0 text-muted-foreground hover:text-foreground"
              onClick={() => onRemovePreset(row.preset.id)}
            >
              ×
            </button>
          </div>
        );
      case "provider":
        return (
          <div
            data-testid="provider-row"
            data-provider={row.provider.id}
            className="flex h-full items-center gap-2 px-3"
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
              className={`ml-auto shrink-0 text-sm ${
                row.provider.tarjetas ? "text-secondary-foreground" : "text-warning"
              }`}
            >
              {stateLabel(row.provider)}
            </span>
          </div>
        );
      case "model": {
        const id = row.model?.id ?? null;
        const selected = provider?.id === row.provider.id && model === id;
        return (
          <div className="flex h-full items-center gap-2 rounded-lg pr-3 pl-10 hover:bg-secondary">
            <button
              type="button"
              data-testid="model-row"
              data-provider={row.provider.id}
              data-model={id ?? ""}
              aria-current={selected}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              onClick={() => pick(row.provider.id, id)}
            >
              <span className="truncate">{row.model?.nombre ?? DEFAULT_MODEL}</span>
              {selected && <span aria-hidden>✓</span>}
            </button>
            {row.model && (
              <button
                type="button"
                aria-label={
                  row.favorite
                    ? `Quitar ${row.model.nombre} de favoritos`
                    : `Marcar ${row.model.nombre} como favorito`
                }
                aria-pressed={row.favorite}
                data-testid="model-favorite"
                className={`shrink-0 ${row.favorite ? "text-warning" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => {
                  if (row.model) onFavorite(row.provider.id, row.model.id, !row.favorite);
                }}
              >
                {row.favorite ? "★" : "☆"}
              </button>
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
    <div ref={root} className="relative min-w-0">
      <button
        type="button"
        data-testid="agent-picker"
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        title={limitsLine(provider) ?? undefined}
        onClick={() => setOpen((value) => !value)}
        className="flex max-w-[280px] items-center gap-2 rounded-lg px-1 py-1 hover:bg-secondary disabled:opacity-50"
      >
        {provider && <ProviderIcon provider={provider} />}
        <span className="truncate text-sm font-medium" data-testid="agent-name">
          {provider?.nombre ?? "Sin proveedor"}
        </span>
        {model && (
          <span className="truncate text-sm text-secondary-foreground" data-testid="agent-model">
            {modelName(provider, model)}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Agente y modelo"
          data-testid="agent-panel"
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            // Enter aquí no debe enviar el mensaje del compositor.
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
            }
          }}
          className="absolute bottom-full left-0 z-20 mb-2 w-[min(440px,calc(100vw-48px))] rounded-xl border border-glass-border bg-glass shadow-menu"
        >
          <div className="p-2">
            <label className="sr-only" htmlFor="agent-search">
              Buscar agente o modelo
            </label>
            <input
              id="agent-search"
              autoFocus
              data-testid="agent-search"
              value={query}
              placeholder="Buscar agente o modelo"
              onChange={(event) => setQuery(event.target.value)}
              className="w-full rounded-lg border border-card-border bg-card px-2 py-1.5 text-compact outline-none! placeholder:text-placeholder"
            />
          </div>
          <div
            ref={list}
            data-testid="agent-list"
            className="overflow-y-auto px-1 text-compact"
            style={{ maxHeight: LIST_HEIGHT }}
          >
            {rows.length === 0 ? (
              <p className="px-3 py-2 text-muted-foreground">Nada coincide con esa búsqueda.</p>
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
          <div className="space-y-2 border-t border-border p-3 text-sm text-secondary-foreground">
            {notice && <p data-testid="agent-notice">{notice}</p>}
            <p data-testid="agent-limits">{limitsLine(provider)}</p>
            {provider && <p data-testid="agent-origin">{originLabel(provider.origen_modelos)}</p>}
            <div className="flex items-center gap-2">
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
                className="min-w-0 flex-1 rounded-lg border border-border bg-card px-2 py-1 outline-none! placeholder:text-placeholder"
              />
              <button
                type="button"
                data-testid="preset-save"
                disabled={!presetName.trim()}
                onClick={savePreset}
                className="shrink-0 underline disabled:opacity-50"
              >
                Guardar
              </button>
              <button
                type="button"
                data-testid="providers-refresh"
                className="shrink-0 underline"
                onClick={onRefresh}
              >
                Comprobar de nuevo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
