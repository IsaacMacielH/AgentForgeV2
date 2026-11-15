import type { JSX } from "react";
import { IconClose } from "./icons";
import { IconButton } from "./ui/IconButton";

/** Fila sobre el compositor que muestra la sugerencia de siguiente mensaje (OC-58). */
export function SuggestionChip({
  text,
  onUse,
  onDismiss,
}: {
  text: string;
  onUse: () => void;
  onDismiss: () => void;
}): JSX.Element | null {
  if (!text) return null;
  return (
    <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
      <div
        data-testid="suggestion"
        className="flex min-h-8 min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card py-1 pr-2 pl-3 shadow-chip"
      >
        <button
          type="button"
          onClick={onUse}
          title="Usar esta sugerencia"
          aria-label="Usar esta sugerencia"
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-base text-foreground transition-colors hover:text-secondary-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <span className="truncate">{text}</span>
        </button>
        <IconButton
          data-testid="suggestion-dismiss"
          size={24}
          label="Descartar"
          onClick={onDismiss}
        >
          <IconClose size={14} />
        </IconButton>
      </div>
    </div>
  );
}
