// Panel flotante pegado a su disparador (interactions.md, «Menús y desplegables»): el vidrio de los menús,
// radio 12, con contenido libre (listas con acciones, campos). Abre del lado pedido si cabe, mide como mucho
// la altura disponible menos 16 y se desplaza por dentro. A diferencia del menú, no deja la ventana inerte:
// un clic fuera lo cierra y sigue su camino. Escape lo cierra y el foco vuelve al disparador. Entra y sale
// como los menús (motion.md, `.animate-slideIn`).
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tabbables } from "./focus";
import { useLeave } from "./leave";
import { floating, floatingStyle } from "./Menu";
import { type Align, place, type Side, transformOrigin } from "./position";

export function Popover({
  label,
  anchorRef,
  onClose,
  side = "bottom",
  align = "start",
  width,
  testId,
  focusFirst = true,
  className = "",
  children,
}: {
  label: string;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  side?: Side;
  align?: Align;
  /** Ancho en px; sin él, el de su contenido. */
  width?: number;
  testId?: string;
  /** Al abrir, el foco entra por lo marcado con `data-autofocus` o por lo primero que se puede usar. */
  focusFirst?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ x: number; y: number; maxHeight: number; side: Side; origin: string } | null>(null);
  useLeave(panel);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Se coloca al abrir y otra vez si su contenido cambia de tamaño (una lista que crece, un texto que llega).
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const put = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const size = { width: element.offsetWidth, height: element.scrollHeight + 2 };
      const placed = place(anchor, size, { width: window.innerWidth, height: window.innerHeight }, { side, align, offset: 6 });
      setSpot((was) =>
        was && was.x === placed.x && was.y === placed.y && was.maxHeight === placed.maxHeight && was.side === placed.side
          ? was
          : { ...placed, origin: transformOrigin(anchor, placed, size) },
      );
    };
    put();
    const observer = new ResizeObserver(put);
    for (const child of Array.from(element.children)) observer.observe(child);
    observer.observe(element);
    return () => observer.disconnect();
    // biome-ignore lint: el disparador y el lado no cambian mientras está abierto.
  }, []);

  useEffect(() => {
    if (!focusFirst || !panel.current) return;
    const first = panel.current.querySelector<HTMLElement>("[data-autofocus]") ?? tabbables(panel.current)[0];
    first?.focus({ preventScroll: true });
  }, [focusFirst]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchorRef.current?.contains(target)) return;
      // Un menú abierto desde el panel vive fuera de él, en su propia capa.
      if ((target as HTMLElement).closest?.('[role="menu"], [data-testid="menu-backdrop"]')) return;
      closeRef.current();
    };
    window.addEventListener("pointerdown", outside, { capture: true });
    return () => window.removeEventListener("pointerdown", outside, { capture: true });
  }, [anchorRef]);

  return createPortal(
    // biome-ignore lint: el panel atiende Escape de lo que lleva dentro.
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      data-testid={testId}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        anchorRef.current?.focus();
      }}
      {...floating(spot, side)}
      style={{ ...floatingStyle(spot), width }}
      className={`floating fixed z-(--z-menu) flex flex-col overflow-y-auto overscroll-contain rounded-nux-md border border-glass-border bg-glass text-compact text-foreground shadow-menu ${className}`}
    >
      {children}
    </div>,
    document.body,
  );
}
