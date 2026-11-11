import { useEffect, useRef, useState } from "react";
import type { Attachment } from "./attachments";
import { attachmentImage } from "./core";

const removeButton =
  "flex size-5 items-center justify-center rounded-full bg-foreground text-sm leading-none text-background hover:opacity-90 disabled:opacity-50";

/** La URL de una imagen adjunta, mientras se ve. */
function useImage(path: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let created: string | null = null;
    let alive = true;
    attachmentImage(path)
      .then((bytes) => {
        if (!alive) return;
        created = URL.createObjectURL(new Blob([bytes]));
        setUrl(created);
      })
      .catch(() => setUrl(null));
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [path]);
  return url;
}

/** La imagen en grande. Se cierra con su ×, con Escape o pulsando fuera. */
function Lightbox({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      data-testid="attachment-preview"
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-8"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <img
        src={url}
        alt={name}
        data-testid="attachment-preview-image"
        className="max-h-full max-w-full rounded-xl object-contain shadow-dialog"
      />
      <button
        ref={close}
        type="button"
        aria-label="Cerrar"
        data-testid="attachment-preview-close"
        onClick={onClose}
        className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-full bg-card text-xl text-foreground shadow-chip hover:bg-secondary"
      >
        ×
      </button>
    </div>
  );
}

function ImageThumb({
  attachment,
  disabled,
  onRemove,
}: {
  attachment: Attachment;
  disabled: boolean;
  onRemove: () => void;
}) {
  const url = useImage(attachment.ruta);
  const [open, setOpen] = useState(false);
  return (
    <li data-testid="attachment" data-kind="imagen" className="relative">
      <button
        type="button"
        aria-label={`Ver ${attachment.nombre} en grande`}
        title={attachment.nombre}
        data-testid="attachment-thumb"
        disabled={!url}
        onClick={() => setOpen(true)}
        className="block size-16 cursor-zoom-in overflow-hidden rounded-lg border border-border bg-muted"
      >
        {url && <img src={url} alt="" className="size-full object-cover" />}
      </button>
      <button
        type="button"
        aria-label={`Quitar ${attachment.nombre}`}
        data-testid="attachment-remove"
        disabled={disabled}
        onClick={onRemove}
        className={`absolute -top-1.5 -right-1.5 ${removeButton}`}
      >
        ×
      </button>
      {open && url && <Lightbox url={url} name={attachment.nombre} onClose={() => setOpen(false)} />}
    </li>
  );
}

/** Los adjuntos del mensaje: miniaturas para las imágenes y el nombre para lo demás, cada uno con su ×. */
export function AttachmentStrip({
  attachments,
  disabled,
  onRemove,
}: {
  attachments: Attachment[];
  disabled: boolean;
  onRemove: (path: string) => void;
}) {
  if (attachments.length === 0) return null;
  return (
    <ul data-testid="attachments" aria-label="Archivos adjuntos" className="flex flex-wrap items-end gap-2 px-4 pt-3">
      {attachments.map((attachment) =>
        attachment.tipo === "imagen" ? (
          <ImageThumb
            key={attachment.ruta}
            attachment={attachment}
            disabled={disabled}
            onRemove={() => onRemove(attachment.ruta)}
          />
        ) : (
          <li
            key={attachment.ruta}
            data-testid="attachment"
            data-kind={attachment.tipo}
            className="flex h-8 max-w-56 items-center gap-2 rounded-lg border border-border bg-muted pr-1.5 pl-2.5 text-sm"
          >
            <span className="min-w-0 truncate" title={attachment.ruta}>
              {attachment.nombre}
            </span>
            <button
              type="button"
              aria-label={`Quitar ${attachment.nombre}`}
              data-testid="attachment-remove"
              disabled={disabled}
              onClick={() => onRemove(attachment.ruta)}
              className={`shrink-0 ${removeButton}`}
            >
              ×
            </button>
          </li>
        ),
      )}
    </ul>
  );
}
