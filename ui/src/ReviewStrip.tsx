import type { JSX } from "react";
import type { Revision } from "./generated/Revision";
import { IconClose } from "./icons";
import { reviewLabel, reviewPreview } from "./review";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";

export function ReviewStrip({
  revision,
  disabled,
  onOpen,
  onSendBack,
  onDismiss,
}: {
  revision: Revision;
  disabled: boolean;
  onOpen: () => void;
  onSendBack: () => void;
  onDismiss: () => void;
}): JSX.Element {
  const isLista = revision.estado === "lista";
  const preview = isLista ? reviewPreview(revision.texto) : "";

  return (
    <div
      data-testid="review-strip"
      data-state={revision.estado}
      className="mx-auto w-full max-w-[816px] px-6 pb-2"
    >
      <section aria-label="Revisión automática" className="rounded-lg border border-border bg-card py-1">
        <div className="flex min-h-8 min-w-0 items-center gap-2 pr-2 pl-3 text-sm">
          <span className="shrink-0 font-medium text-foreground">
            {reviewLabel(revision)}
          </span>
          {isLista && preview && (
            <span
              data-testid="review-preview"
              className="min-w-0 flex-1 truncate text-muted-foreground"
              title={preview}
            >
              {preview}
            </span>
          )}
          {!preview && <div className="min-w-0 flex-1" />}

          <Button
            variant="ghost"
            data-testid="review-open"
            disabled={disabled}
            onClick={onOpen}
          >
            Ver
          </Button>

          {isLista && !revision.enviada && (
            <Button
              variant="primary"
              data-testid="review-send"
              disabled={disabled}
              onClick={onSendBack}
            >
              Enviar al agente
            </Button>
          )}

          <IconButton
            data-testid="review-dismiss"
            size={24}
            label="Descartar la revisión"
            disabled={disabled}
            onClick={onDismiss}
          >
            <IconClose size={14} />
          </IconButton>
        </div>
      </section>
    </div>
  );
}
