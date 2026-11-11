// Pestañas (interactions.md, «Pestaña del panel»): texto --secondary-foreground; la activa en --foreground con
// fondo en píldora; al pasar el ratón aparece su botón de cierre. Las flechas cambian de pestaña (activación
// automática), Inicio y Fin van a los extremos y Supr cierra la enfocada si se puede cerrar.
import { type DragEvent, type ReactNode, useRef } from "react";
import { IconClose } from "../icons";
import { moveIndex } from "./keys";

export type Tab = {
  id: string;
  label: string;
  icon?: ReactNode;
  closable?: boolean;
  /** Atributos `data-*` de su botón. */
  data?: Record<`data-${string}`, string | undefined>;
};

export function Tabs({
  label,
  tabs,
  value,
  onChange,
  onClose,
  onDragStart,
  testId,
  tabTestId,
  closeTestId,
  className = "",
}: {
  label: string;
  tabs: Tab[];
  value: string;
  onChange: (id: string) => void;
  onClose?: (id: string) => void;
  /** Con él, las pestañas se pueden arrastrar. */
  onDragStart?: (id: string, event: DragEvent<HTMLButtonElement>) => void;
  testId?: string;
  /** El `data-testid` de cada pestaña; sin él, `${testId}-${id}`. */
  tabTestId?: string;
  closeTestId?: string;
  className?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const current = tabs.findIndex((tab) => tab.id === value);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const focused = buttons.current.findIndex((button) => button === document.activeElement);
    if (event.key === "Delete" && onClose && focused >= 0 && tabs[focused]?.closable) {
      event.preventDefault();
      onClose(tabs[focused].id);
      return;
    }
    const next = moveIndex(
      tabs.map(() => false),
      focused >= 0 ? focused : current,
      event.key,
      "horizontal",
    );
    if (next === null) return;
    event.preventDefault();
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.id);
    buttons.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      data-testid={testId}
      onKeyDown={onKeyDown}
      className={`flex min-w-0 items-center gap-1 ${className}`}
    >
      {tabs.map((tab, index) => {
        const selected = tab.id === value;
        return (
          <div key={tab.id} className="group/tab relative flex min-w-0 shrink items-center">
            <button
              ref={(node) => {
                buttons.current[index] = node;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              data-testid={tabTestId ?? (testId ? `${testId}-${tab.id}` : undefined)}
              {...tab.data}
              draggable={onDragStart ? true : undefined}
              onDragStart={onDragStart ? (event) => onDragStart(tab.id, event) : undefined}
              onClick={() => onChange(tab.id)}
              className={`flex h-7 max-w-[220px] min-w-0 cursor-default items-center gap-1.5 rounded-full px-2.5 text-base whitespace-nowrap ${
                tab.closable && onClose ? "pr-7" : ""
              } ${selected ? "bg-secondary text-foreground" : "text-secondary-foreground hover:text-foreground"}`}
            >
              {tab.icon && <span className="flex shrink-0">{tab.icon}</span>}
              <span className="truncate">{tab.label}</span>
            </button>
            {tab.closable && onClose && (
              <button
                type="button"
                aria-label={`Cerrar ${tab.label}`}
                data-testid={closeTestId}
                tabIndex={-1}
                onClick={() => onClose(tab.id)}
                className="absolute right-1 flex size-5 cursor-default items-center justify-center rounded-full text-muted-foreground opacity-0 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100 hover:bg-secondary hover:text-foreground"
              >
                <IconClose size={14} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
