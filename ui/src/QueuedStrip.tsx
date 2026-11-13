// La franja de la cola (fase OC-03): sobre el compositor, los mensajes que esperan a que termine el turno,
// en el orden en que se entregarán. Se pinta lo que manda el núcleo; cada fila se puede editar (vuelve al
// campo) o quitar, y si el turno anterior no terminó bien, la cola espera a que se pida enviarla.
import type { JSX } from "react";
import type { MensajeEnCola } from "./generated/MensajeEnCola";
import { IconClose, IconEdit } from "./icons";
import { queuedPreview } from "./queue";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { ScrollArea } from "./ui/ScrollArea";

export function QueuedStrip({
  items,
  held,
  disabled,
  onEdit,
  onRemove,
  onDeliver,
}: {
  /** Los mensajes en cola, en orden de entrega. */
  items: MensajeEnCola[];
  /** La cola está parada: el turno anterior no terminó bien. */
  held: boolean;
  disabled: boolean;
  onEdit: (item: MensajeEnCola) => void;
  onRemove: (item: MensajeEnCola) => void;
  onDeliver: () => void;
}): JSX.Element | null {
  if (items.length === 0) return null;
  return (
    <div data-testid="queued-strip" className="mx-auto w-full max-w-[816px] px-6 pb-2">
      <section aria-label="Mensajes en cola" className="rounded-lg border border-border bg-card py-1">
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 px-3">
          <span className="text-sm text-muted-foreground">En cola · {items.length}</span>
          {held && (
            <span className="ml-auto flex min-w-0 items-center gap-2">
              <span data-testid="queue-held" className="min-w-0 text-sm text-muted-foreground">
                El turno anterior no terminó: la cola espera
              </span>
              <Button variant="secondary" data-testid="queue-deliver" disabled={disabled} onClick={onDeliver}>
                Enviar ahora
              </Button>
            </span>
          )}
        </div>
        {/* Como mucho cinco filas a la vista (5 × 32 px); el resto, desplazando. */}
        <ScrollArea viewportClassName="max-h-40">
          <ul role="list" className="flex flex-col">
            {items.map((item) => (
              <li key={item.id} data-testid="queued-item" className="flex min-h-8 min-w-0 items-center gap-2 py-0.5 pr-2 pl-3">
                <span className="min-w-0 flex-1 truncate text-base text-foreground">
                  {queuedPreview(item.texto)}
                  {item.adjuntos.length > 0 && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {item.adjuntos.length} {item.adjuntos.length === 1 ? "adjunto" : "adjuntos"}
                    </span>
                  )}
                  {item.error && (
                    <span data-testid="queued-error" className="block truncate text-sm text-warning">
                      {item.error}
                    </span>
                  )}
                </span>
                <IconButton
                  data-testid="queued-edit"
                  size={24}
                  label="Editar"
                  disabled={disabled}
                  onClick={() => onEdit(item)}
                >
                  <IconEdit size={14} />
                </IconButton>
                <IconButton
                  data-testid="queued-remove"
                  size={24}
                  label="Quitar de la cola"
                  disabled={disabled}
                  onClick={() => onRemove(item)}
                >
                  <IconClose size={14} />
                </IconButton>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </section>
    </div>
  );
}
