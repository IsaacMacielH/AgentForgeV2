// El Inbox de la barra lateral (propio de AgentForge): lo que te necesita, con su punto de color, y sus
// acciones como botones fantasma de 24 px (~estimado: la referencia no tiene Inbox).
import type { InboxItem } from "./attention";
import { Button } from "./ui/Button";
import { Tooltip } from "./ui/Tooltip";

const action = "h-6! px-2! text-sm!";

function dotOf(kind: InboxItem["kind"]): string {
  switch (kind) {
    case "approval":
      return "bg-warning";
    case "failed":
      return "bg-error";
    case "done":
      return "bg-success";
  }
}

function detailOf(item: InboxItem): string {
  switch (item.kind) {
    case "approval":
      return item.approval.summary;
    case "failed":
      return item.detail;
    case "done":
      return "Terminó, sin ver";
  }
}

export function Inbox({
  items,
  disabled,
  onOpen,
  onAllow,
  onDeny,
  onDismiss,
}: {
  items: InboxItem[];
  disabled: boolean;
  onOpen: (conversation: string) => void;
  onAllow: (approval: string) => void;
  onDeny: (approval: string) => void;
  onDismiss: (conversation: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Inbox" data-testid="inbox" className="mt-4 max-h-[45%] shrink-0 overflow-y-auto px-2">
      <h2 className="axes-ui flex h-8 items-center justify-between px-2 text-sm font-medium tracking-[-0.18px] text-muted-foreground">
        Inbox
        <span
          data-testid="inbox-count"
          aria-label={`${items.length} pendientes`}
          className="rounded-full bg-muted px-2 text-sm text-secondary-foreground"
        >
          {items.length}
        </span>
      </h2>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li
            key={item.kind === "approval" ? item.approval.id : `${item.kind}-${item.conversation}`}
            data-testid="inbox-item"
            data-kind={item.kind}
            data-conversation={item.conversation}
            className="rounded-lg px-2 py-1.5 hover:bg-sidebar-muted"
          >
            <button
              type="button"
              data-testid="inbox-open"
              className="block w-full cursor-default text-left"
              onClick={() => onOpen(item.conversation)}
            >
              <span className="flex items-center gap-2 text-base">
                <span aria-hidden className={`size-2 shrink-0 rounded-full ${dotOf(item.kind)}`} />
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
              </span>
              <Tooltip content={detailOf(item)} side="right">
                <span className="mt-0.5 block truncate pl-4 text-sm text-secondary-foreground">{detailOf(item)}</span>
              </Tooltip>
            </button>
            {item.kind === "approval" && (
              <span className="mt-1 flex gap-1 pl-2">
                <Button
                  variant="primary"
                  data-testid="inbox-allow"
                  disabled={disabled}
                  className={action}
                  onClick={() => onAllow(item.approval.id)}
                >
                  Permitir
                </Button>
                <Button
                  variant="ghost"
                  data-testid="inbox-deny"
                  disabled={disabled}
                  className={action}
                  onClick={() => onDeny(item.approval.id)}
                >
                  Rechazar
                </Button>
              </span>
            )}
            {item.kind !== "approval" && (
              <span className="mt-1 flex pl-2">
                <Button
                  variant="ghost"
                  data-testid="inbox-dismiss"
                  disabled={disabled}
                  className={action}
                  onClick={() => onDismiss(item.conversation)}
                >
                  Marcar como visto
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
