import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Una fila del menú. Los grupos de opciones (radio) se abren en un submenú. */
export type MenuItem =
  | {
      kind: "submenu";
      label: string;
      testId: string;
      options: { label: string; value: string; checked: boolean; onSelect: () => void }[];
    }
  | { kind: "check"; label: string; testId: string; checked: boolean; onToggle: () => void }
  | {
      kind: "action";
      label: string;
      testId: string;
      disabled?: boolean;
      onAction: () => void;
      icon?: ReactNode;
      /** Lo que no se puede deshacer, en rojo. */
      destructive?: boolean;
    }
  /** Un submenú de acciones, que se abre también al pasar el ratón. */
  | {
      kind: "flyout";
      label: string;
      testId: string;
      icon?: ReactNode;
      options: { label: string; testId: string; onAction: () => void; disabled?: boolean }[];
    }
  /** Una opción de un grupo, directamente en el menú (se elige y se cierra). */
  | { kind: "radio"; label: string; testId: string; checked: boolean; onSelect: () => void }
  /** Un rótulo sin acción que titula las filas siguientes. */
  | { kind: "heading"; label: string }
  | { kind: "separator" };

const ROW = "flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-compact outline-none hover:bg-secondary focus-visible:bg-secondary disabled:opacity-40 disabled:hover:bg-transparent";

function Check() {
  return (
    <span aria-hidden className="text-secondary-foreground">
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
 * dentro de un contenedor `relative`, o con `fixedAt` en la ventana, sin que un contenedor
 * con desplazamiento lo recorte. Escape y pulsar fuera lo cierran; las flechas navegan.
 */
export function Menu({
  items,
  label,
  anchorRef,
  onClose,
  placement = "right-0 w-[260px]",
  fixedAt,
}: {
  items: MenuItem[];
  label: string;
  /** El botón que lo abre: pulsarlo no cuenta como «fuera» y recupera el foco al cerrar. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Clases de posición y ancho respecto al contenedor `relative`. */
  placement?: string;
  /** En la ventana, bajo este punto; si no cabe, sube o se corre a la izquierda. Pide `placement` solo con el ancho. */
  fixedAt?: { top: number; left: number; above?: number };
}) {
  const root = useRef<HTMLDivElement>(null);
  /** Dónde queda, ya ajustado para que quepa en la ventana. */
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!fixedAt || !root.current) return;
    const box = root.current.getBoundingClientRect();
    const fitsBelow = fixedAt.top + box.height <= window.innerHeight - 8;
    const top = fitsBelow
      ? fixedAt.top
      : Math.max(8, (fixedAt.above ?? fixedAt.top) - box.height);
    const left = Math.max(8, Math.min(fixedAt.left, window.innerWidth - box.width - 8));
    setSpot({ top, left });
  }, [fixedAt]);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const flyouts = items.flatMap((item) => (item.kind === "flyout" ? [item.label] : []));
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

  const menu = (
    <div
      ref={root}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      // Hasta medirlo no se ve, pero ya puede recibir el foco (`visibility: hidden` no lo permite).
      style={fixedAt ? { top: spot?.top ?? fixedAt.top, left: spot?.left ?? fixedAt.left, opacity: spot ? 1 : 0 } : undefined}
      className={`${
        fixedAt ? "fixed z-50" : "absolute top-full z-30 mt-1"
      } rounded-lg border border-glass-border bg-glass py-1 shadow-menu ${placement}`}
    >
      {items.map((item, index) => {
        if (item.kind === "separator") return <hr key={index} role="separator" className="my-1 border-border" />;
        if (item.kind === "heading") {
          return (
            <div key={index} role="presentation" className="px-3 pt-1.5 pb-1 text-xs text-muted-foreground">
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
              className={`${ROW} ${item.destructive ? "text-error" : ""}`}
              onMouseEnter={() => setOpenSub((open) => (open && flyouts.includes(open) ? null : open))}
              onClick={() => {
                item.onAction();
                close();
              }}
            >
              <span className="flex items-center gap-2">
                {item.icon && <span className="shrink-0 text-secondary-foreground">{item.icon}</span>}
                {item.label}
              </span>
            </button>
          );
        }
        if (item.kind === "flyout") {
          const open = openSub === item.label;
          return (
            // biome-ignore lint: el ratón abre el submenú; con teclado, el botón y las flechas.
            <div key={index} className="relative" onMouseEnter={() => setOpenSub(item.label)}>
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
                onClick={() => setOpenSub(item.label)}
              >
                <span className="flex items-center gap-2">
                  {item.icon && <span className="shrink-0 text-secondary-foreground">{item.icon}</span>}
                  {item.label}
                </span>
                <Chevron />
              </button>
              {open && (
                <div
                  role="menu"
                  aria-label={item.label}
                  data-submenu
                  className="absolute top-0 left-full z-40 ml-1 w-[210px] rounded-lg border border-glass-border bg-glass py-1 shadow-menu"
                >
                  {item.options.map((option) => (
                    <button
                      key={option.testId}
                      type="button"
                      role="menuitem"
                      data-mi="action"
                      data-testid={option.testId}
                      disabled={option.disabled}
                      tabIndex={-1}
                      className={ROW}
                      onClick={() => {
                        option.onAction();
                        close();
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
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
              <span className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted-foreground">
                {current?.label}
                <Chevron />
              </span>
            </button>
            {open && (
              <div
                role="menu"
                aria-label={item.label}
                data-submenu
                className="absolute top-0 left-full z-40 ml-1 w-[200px] rounded-lg border border-glass-border bg-glass py-1 shadow-menu"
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
  return fixedAt ? createPortal(menu, document.body) : menu;
}
