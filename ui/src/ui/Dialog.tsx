// Diálogo (tokens.md, 4 y 6; interactions.md, «Foco y teclado»): radio 24 y sombra de diálogo sobre el
// fondo --scrim. Atrapa el foco: entra por lo marcado con `data-autofocus` o por lo primero que se puede usar,
// Tab da la vuelta dentro, Escape lo cierra y el foco vuelve a donde estaba. No uses `autoFocus`: React no lo
// deja en el DOM, y con StrictMode la limpieza del efecto devuelve el foco fuera antes de la segunda pasada.
// Entra en 200 ms, el fondo con opacidad y el panel además con escala de 0,95 (motion.md, `modalFadeIn` y
// `modalScaleIn`); la referencia no declara salida, así que se cierra sin transición.
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tabbables, trapTab } from "./focus";

export function Dialog({
  title,
  description,
  children,
  footer,
  onClose,
  width = 448,
  dismissable = true,
  testId,
  bare = false,
  className = "",
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Las acciones, abajo a la derecha. */
  footer?: ReactNode;
  onClose: () => void;
  /** Ancho máximo en px. */
  width?: number;
  /** Con `false`, ni Escape ni un clic fuera lo cierran: hay que elegir. */
  dismissable?: boolean;
  testId?: string;
  /** Sin relleno ni título a la vista (lo lee el lector de pantalla): el contenido pone su propia forma. */
  bare?: boolean;
  className?: string;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Quién tenía el foco antes de abrir: se mira al dibujarlo, antes de que nada dentro lo mueva.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  before.current = opener;

  useEffect(() => {
    const root = panel.current;
    if (root && !root.contains(document.activeElement)) {
      const first = root.querySelector<HTMLElement>("[data-autofocus]") ?? tabbables(root)[0] ?? root;
      first.focus();
    }
    return () => {
      // El que abrió el diálogo recupera el foco, si sigue en la página.
      if (before.current?.isConnected) before.current.focus();
    };
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && dismissable) {
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
      return;
    }
    if (event.key !== "Tab" || !panel.current) return;
    const items = tabbables(panel.current);
    const next = trapTab(items.length, items.indexOf(document.activeElement as HTMLElement), event.shiftKey);
    event.preventDefault();
    if (next !== null) items[next]?.focus();
  };

  return createPortal(
    <div
      className="enter-scrim fixed inset-0 z-(--z-dialog) flex items-center justify-center bg-scrim p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && dismissable) closeRef.current();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        data-testid={testId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        style={{ maxWidth: width }}
        className={`enter-dialog w-full rounded-nux-2xl border border-glass-border bg-card shadow-dialog outline-none ${
          bare ? "flex overflow-hidden" : "p-6"
        } ${className}`}
      >
        <h2 id={`${id}-title`} className={bare ? "sr-only" : "text-lg font-medium text-foreground"}>
          {title}
        </h2>
        {description && (
          <div id={`${id}-description`} className="mt-2 text-base text-secondary-foreground">
            {description}
          </div>
        )}
        {children && (bare ? children : <div className="mt-4">{children}</div>)}
        {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
