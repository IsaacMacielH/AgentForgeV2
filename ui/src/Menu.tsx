import { type RefObject, useEffect, useRef, useState } from "react";

/** Una fila del menú. Los grupos de opciones (radio) se abren en un submenú. */
export type MenuItem =
  | {
      kind: "submenu";
      label: string;
      testId: string;
      options: { label: string; value: string; checked: boolean; onSelect: () => void }[];
    }
  | { kind: "check"; label: string; testId: string; checked: boolean; onToggle: () => void }
  | { kind: "action"; label: string; testId: string; disabled?: boolean; onAction: () => void }
  /** Una opción de un grupo, directamente en el menú (se elige y se cierra). */
  | { kind: "radio"; label: string; testId: string; checked: boolean; onSelect: () => void }
  /** Un rótulo sin acción que titula las filas siguientes. */
  | { kind: "heading"; label: string }
  | { kind: "separator" };

const ROW = "flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[13px] outline-none hover:bg-hover focus-visible:bg-hover disabled:opacity-40 disabled:hover:bg-transparent";

function Check() {
  return (
    <span aria-hidden className="text-ink-soft">
      ✓
    </span>
  );
}

function Chevron() {
  return (
    <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      <polyline points="4,2 8,6 4,10" />
    </svg>
  );
}

/**
 * Menú desplegable reutilizable (superficie elevada, ~260 px). Se coloca con `absolute`
 * dentro de un contenedor `relative`. Escape y pulsar fuera lo cierran; las flechas navegan.
 */
export function Menu({
  items,
  label,
  anchorRef,
  onClose,
  placement = "right-0 w-[260px]",
}: {
  items: MenuItem[];
  label: string;
  /** El botón que lo abre: pulsarlo no cuenta como «fuera» y recupera el foco al cerrar. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Clases de posición y ancho respecto al contenedor `relative`. */
  placement?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  /** Mover el foco a la primera opción del submenú recién abierto con el teclado. */
  const focusSub = useRef(false);

  const topRows = () =>
    Array.from(root.current?.querySelectorAll<HTMLElement>(":scope > [data-mi], :scope > div > [data-mi]") ?? []).filter(
      (row) => !(row as HTMLButtonElement).disabled,
    );

  const close = () => {
    onClose();
    anchorRef.current?.focus();
  };

  // El foco entra en el menú al abrirlo.
  useEffect(() => {
    topRows()[0]?.focus();
  }, []);

  useEffect(() => {
    if (openSub !== null && focusSub.current) {
      focusSub.current = false;
      root.current?.querySelector<HTMLElement>("[data-submenu] [data-mi]")?.focus();
    }
  }, [openSub]);

  // Pulsar fuera cierra.
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !anchorRef.current?.contains(target)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose, anchorRef]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const sub = target.closest<HTMLElement>("[data-submenu]");
    const rows = sub
      ? Array.from(sub.querySelectorAll<HTMLElement>("[data-mi]"))
      : topRows();
    const at = rows.indexOf(target);
    const go = (index: number) => {
      event.preventDefault();
      rows[(index + rows.length) % rows.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        return go(at + 1);
      case "ArrowUp":
        return go(at - 1);
      case "Home":
        return go(0);
      case "End":
        return go(rows.length - 1);
      case "ArrowRight":
        if (target.dataset.mi === "submenu") {
          event.preventDefault();
          focusSub.current = true;
          setOpenSub(target.dataset.label ?? null);
        }
        return;
      case "ArrowLeft":
        if (sub) {
          event.preventDefault();
          const parent = root.current?.querySelector<HTMLElement>(`[data-mi="submenu"][data-label="${openSub}"]`);
          setOpenSub(null);
          parent?.focus();
        }
        return;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        if (sub) {
          const parent = root.current?.querySelector<HTMLElement>(`[data-mi="submenu"][data-label="${openSub}"]`);
          setOpenSub(null);
          parent?.focus();
        } else {
          close();
        }
        return;
    }
  };

  return (
    <div
      ref={root}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`absolute top-full z-30 mt-1 rounded-[8px] border border-line-strong bg-raised py-1 shadow-lg ${placement}`}
    >
      {items.map((item, index) => {
        if (item.kind === "separator") return <hr key={index} role="separator" className="my-1 border-line" />;
        if (item.kind === "heading") {
          return (
            <div key={index} role="presentation" className="px-3 pt-1.5 pb-1 text-[11px] text-ink-faint">
              {item.label}
            </div>
          );
        }
        if (item.kind === "radio") {
          return (
            <button
              key={index}
              type="button"
              role="menuitemradio"
              aria-checked={item.checked}
              data-mi="radio"
              data-testid={item.testId}
              tabIndex={-1}
              className={ROW}
              onClick={() => {
                item.onSelect();
                close();
              }}
            >
              <span>{item.label}</span>
              {item.checked && <Check />}
            </button>
          );
        }
        if (item.kind === "action") {
          return (
            <button
              key={index}
              type="button"
              role="menuitem"
              data-mi="action"
              data-testid={item.testId}
              disabled={item.disabled}
              tabIndex={-1}
              className={ROW}
              onClick={() => {
                item.onAction();
                close();
              }}
            >
              {item.label}
            </button>
          );
        }
        if (item.kind === "check") {
          return (
            <button
              key={index}
              type="button"
              role="menuitemcheckbox"
              aria-checked={item.checked}
              data-mi="check"
              data-testid={item.testId}
              tabIndex={-1}
              className={ROW}
              onClick={item.onToggle}
            >
              <span>{item.label}</span>
              {item.checked && <Check />}
            </button>
          );
        }
        const open = openSub === item.label;
        const current = item.options.find((option) => option.checked);
        return (
          <div key={index} className="relative">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open}
              data-mi="submenu"
              data-label={item.label}
              data-testid={item.testId}
              tabIndex={-1}
              className={ROW}
              onClick={() => setOpenSub(open ? null : item.label)}
            >
              <span className="whitespace-nowrap">{item.label}</span>
              <span className="flex items-center gap-1.5 text-[12px] whitespace-nowrap text-ink-faint">
                {current?.label}
                <Chevron />
              </span>
            </button>
            {open && (
              <div
                role="menu"
                aria-label={item.label}
                data-submenu
                className="absolute top-0 left-full z-40 ml-1 w-[200px] rounded-[8px] border border-line-strong bg-raised py-1 shadow-lg"
              >
                {item.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option.checked}
                    data-mi="radio"
                    data-testid={`${item.testId}-${option.value}`}
                    tabIndex={-1}
                    className={ROW}
                    onClick={() => {
                      option.onSelect();
                      close();
                    }}
                  >
                    <span>{option.label}</span>
                    {option.checked && <Check />}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
