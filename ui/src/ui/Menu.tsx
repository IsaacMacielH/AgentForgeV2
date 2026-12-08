// Menú (inventory.md, 4 y 6; tokens.md, 3, 4 y 6; interactions.md, «Menús y desplegables»).
// Vidrio de radio 12 con 4 px de relleno; entradas de 27 px, radio 7, icono de 16 y atajo a la derecha;
// submenús que abren al pasar el ratón, a la derecha o, sin sitio, a la izquierda. Abre pegado a su
// disparador, debajo si cabe; mide como mucho la altura disponible menos 16 y se desplaza por dentro.
// Mientras está abierto, el resto de la ventana queda inerte: un clic fuera solo lo cierra.
// Teclado: flechas, Inicio y Fin, escribir para buscar, → abre un submenú, ← y Escape cierran un nivel,
// Intro y Espacio eligen, Tab cierra. Al cerrar, el foco vuelve al disparador.
// Entra y sale en 150 ms desde su disparador (motion.md, `.animate-slideIn`; clases en motion.css).
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconCheck, IconChevron } from "../icons";
import { moveIndex, TYPEAHEAD_MS, typeahead } from "./keys";
import { useLeave } from "./leave";
import { type Align, place, type Rect, type Side, transformOrigin } from "./position";

/** Una fila del menú. */
export type MenuItem =
  /** Un grupo de opciones (radio) en un submenú; la fila enseña la elegida. */
  | {
      kind: "submenu";
      label: string;
      testId: string;
      icon?: ReactNode;
      options: { label: string; value: string; checked: boolean; onSelect: () => void }[];
    }
  /** Se marca y se desmarca sin cerrar el menú. */
  | { kind: "check"; label: string; testId: string; checked: boolean; onToggle: () => void; icon?: ReactNode }
  | {
      kind: "action";
      label: string;
      testId: string;
      disabled?: boolean;
      onAction: () => void;
      icon?: ReactNode;
      /** Se enseña a la derecha, en tono tenue. */
      shortcut?: string;
      /** Lo que no se puede deshacer, en rojo. */
      destructive?: boolean;
      /** Una segunda línea en tono tenue: la fila crece. */
      description?: string;
    }
  /** Un submenú de acciones. */
  | {
      kind: "flyout";
      label: string;
      testId: string;
      icon?: ReactNode;
      options: { label: string; testId: string; onAction: () => void; disabled?: boolean; shortcut?: string }[];
    }
  /** Una opción de un grupo, directamente en el menú (se elige y se cierra). */
  | {
      kind: "radio";
      label: string;
      testId: string;
      checked: boolean;
      onSelect: () => void;
      icon?: ReactNode;
      /** Una segunda línea en tono tenue (selector de permisos, inventory.md, 6). */
      description?: string;
      disabled?: boolean;
      /** Una etiqueta discreta a la derecha, como `Sin barrera` en el selector de permisos. */
      trailing?: ReactNode;
      /**
       * Apagado pero legible: ni acento ni opacidad, para que el texto siga por encima de 3:1
       * (selector de permisos con un agente de solo lectura).
       */
      muted?: boolean;
    }
  /** Un rótulo sin acción que titula las filas siguientes. */
  | { kind: "heading"; label: string }
  | { kind: "separator" };

export const MENU_ROW =
  "menu-item flex h-[27px] w-full shrink-0 cursor-default items-center gap-1.5 rounded-(--nux-radius-menu-item) pt-1 pr-2 pb-1 pl-1.5 text-left text-compact text-secondary-foreground outline-none! focus:bg-secondary focus:text-foreground aria-expanded:bg-secondary aria-expanded:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

const SURFACE =
  "floating fixed z-(--z-menu) flex min-w-40 flex-col gap-px overflow-y-auto overscroll-contain rounded-nux-md border border-glass-border bg-glass p-1 shadow-menu [scrollbar-width:none]";

/** Cada fila de un nivel: las de ese menú, no las de sus submenús. */
function rowsOf(level: HTMLElement | null): HTMLElement[] {
  return Array.from(level?.querySelectorAll<HTMLElement>("[data-mi]") ?? []).filter(
    (row) => row.closest('[role="menu"]') === level,
  );
}

type Spot = { x: number; y: number; maxHeight: number; side: Side; origin: string };

/**
 * Lo que comparten lo que flota y se mide antes de verse (menú, submenú, panel flotante): el lado al que abre
 * y, ya medido, `data-placed`, que es lo que arranca su entrada en motion.css.
 */
export function floating(spot: { side: Side } | null, side: Side) {
  return { "data-side": spot?.side ?? side, "data-placed": spot ? "" : undefined };
}

export function floatingStyle(spot: { x: number; y: number; maxHeight?: number; origin?: string } | null): React.CSSProperties {
  return {
    left: spot?.x ?? 0,
    top: spot?.y ?? 0,
    maxHeight: spot?.maxHeight,
    // Hasta medirlo no se ve, pero ya puede recibir el foco (`visibility: hidden` no lo permite).
    opacity: spot ? undefined : 0,
    ["--transform-origin" as string]: spot?.origin,
  };
}

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Lo que va a la derecha de una fila. */
function Trail({ children }: { children: ReactNode }) {
  return <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-4 text-sm whitespace-nowrap text-muted-foreground">{children}</span>;
}

function Icon({ children }: { children?: ReactNode }) {
  return children ? <span className="flex size-4 shrink-0 items-center justify-center">{children}</span> : null;
}

/** ~estimado: una fila con descripción crece a dos líneas, con el icono centrado en ellas (19-permissions-selector.png). */
const TALL = "h-auto! min-h-[27px] py-1.5! gap-2.5!";

/** El rótulo de una fila y, si la tiene, su descripción debajo. */
function Label({ label, description }: { label: string; description?: string }) {
  if (!description) return <span className="truncate">{label}</span>;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-base">{label}</span>
      <span className="text-compact text-muted-foreground">{description}</span>
    </span>
  );
}

export function Menu({
  items,
  label,
  anchorRef,
  onClose,
  side = "bottom",
  align = "start",
  width,
  at,
}: {
  items: MenuItem[];
  label: string;
  /** El que lo abre: recupera el foco al cerrar y es la referencia de su posición. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  side?: Side;
  align?: Align;
  /** Ancho fijo en px; sin él, el que pida su contenido, de 160 px como mínimo. */
  width?: number;
  /** En lugar del disparador, este punto de la ventana (un menú contextual). */
  at?: { x: number; y: number };
}) {
  const root = useRef<HTMLDivElement>(null);
  const sub = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [subSpot, setSubSpot] = useState<Spot | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  /** Al abrir un submenú con el teclado, el foco entra en su primera opción. */
  const focusSub = useRef(false);
  const typed = useRef({ text: "", at: 0 });

  const anchorRect = (): Rect => {
    if (at) return { x: at.x, y: at.y, width: 0, height: 0 };
    const box = anchorRef.current?.getBoundingClientRect();
    return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : { x: 8, y: 8, width: 0, height: 0 };
  };

  useLayoutEffect(() => {
    if (!root.current) return;
    const size = root.current.getBoundingClientRect();
    const anchor = anchorRect();
    const placed = place(anchor, size, viewport(), { side, align, offset: 4 });
    setSpot({ ...placed, origin: transformOrigin(anchor, placed, size) });
    // biome-ignore lint: se coloca una vez al abrir.
  }, []);

  useLayoutEffect(() => {
    if (openSub === null || !sub.current) {
      setSubSpot(null);
      return;
    }
    const row = root.current?.querySelector<HTMLElement>(`[data-mi="submenu"][data-label="${CSS.escape(openSub)}"]`);
    if (!row) return;
    const box = row.getBoundingClientRect();
    const size = sub.current.getBoundingClientRect();
    // El submenú arranca a la altura de su fila: se sube lo que miden su borde y su relleno (5 px).
    const anchor = { x: box.x, y: box.y - 5, width: box.width, height: box.height };
    const placed = place(anchor, size, viewport(), { side: "right", align: "start", offset: 4 });
    setSubSpot({ ...placed, origin: transformOrigin(box, placed, size) });
  }, [openSub]);

  useLeave(root);
  useLeave(sub, openSub);

  const close = () => {
    onClose();
    anchorRef.current?.focus();
  };

  // El foco entra en la opción elegida, si la hay; si no, en la primera fila que se puede usar.
  useEffect(() => {
    const rows = rowsOf(root.current).filter((row) => !(row as HTMLButtonElement).disabled);
    (rows.find((row) => row.getAttribute("aria-checked") === "true") ?? rows[0])?.focus();
  }, []);

  useEffect(() => {
    if (openSub !== null && focusSub.current && subSpot) {
      focusSub.current = false;
      rowsOf(sub.current)
        .find((row) => !(row as HTMLButtonElement).disabled)
        ?.focus();
    }
  }, [openSub, subSpot]);

  const parentRow = () =>
    openSub === null
      ? null
      : root.current?.querySelector<HTMLElement>(`[data-mi="submenu"][data-label="${CSS.escape(openSub)}"]`);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const inSub = sub.current?.contains(target) ?? false;
    const rows = rowsOf(inSub ? sub.current : root.current);
    const disabled = rows.map((row) => (row as HTMLButtonElement).disabled === true);
    const current = rows.indexOf(target);
    const go = (index: number | null) => {
      if (index === null) return;
      event.preventDefault();
      rows[index]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End":
        return go(moveIndex(disabled, current, event.key));
      case "ArrowRight":
        if (!inSub && target.dataset.mi === "submenu") {
          event.preventDefault();
          focusSub.current = true;
          setOpenSub(target.dataset.label ?? null);
        }
        return;
      case "ArrowLeft":
        if (inSub) {
          event.preventDefault();
          const parent = parentRow();
          setOpenSub(null);
          parent?.focus();
        }
        return;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        if (inSub) {
          const parent = parentRow();
          setOpenSub(null);
          parent?.focus();
        } else {
          close();
        }
        return;
      case "Tab":
        event.preventDefault();
        close();
        return;
    }
    // Escribir lleva a la fila que empieza por lo escrito.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== " ") {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < TYPEAHEAD_MS ? typed.current.text : "") + event.key, at: now };
      const labels = rows.map((row) => row.dataset.label ?? row.textContent ?? "");
      go(typeahead(labels, disabled, current, typed.current.text));
    }
  };

  /** Pasar el ratón por una fila la resalta (es la que tiene el foco) y cierra el submenú de otra. */
  const hover = (event: React.PointerEvent<HTMLElement>, opens?: string) => {
    const row = event.currentTarget;
    if (!(row as HTMLButtonElement).disabled) row.focus({ preventScroll: true });
    const inSub = sub.current?.contains(row) ?? false;
    if (!inSub) setOpenSub(opens ?? null);
  };

  const subItem = openSub === null ? undefined : items.find((item) => item.kind !== "separator" && item.kind !== "heading" && item.label === openSub);

  const menu = (
    <>
      {/* El resto de la ventana, inerte: un clic fuera solo cierra. */}
      <div
        aria-hidden
        data-testid="menu-backdrop"
        className="fixed inset-0 z-(--z-menu)"
        onPointerDown={(event) => {
          event.preventDefault();
          close();
        }}
        onContextMenu={(event) => event.preventDefault()}
      />
      {/* biome-ignore lint: el menú gestiona el teclado de sus filas. */}
      <div
        ref={root}
        role="menu"
        aria-label={label}
        onKeyDown={onKeyDown}
        {...floating(spot, side)}
        style={{
          ...floatingStyle(spot),
          width,
        }}
        className={SURFACE}
      >
        {items.map((item, index) => {
          if (item.kind === "separator") {
            return <div key={index} role="separator" className="-mx-1 my-1 h-px shrink-0 bg-border" />;
          }
          if (item.kind === "heading") {
            return (
              <div key={index} role="presentation" className="px-1.5 pt-1.5 pb-1 text-sm text-muted-foreground">
                {item.label}
              </div>
            );
          }
          if (item.kind === "radio" || item.kind === "check") {
            const description = item.kind === "radio" ? item.description : undefined;
            return (
              <button
                key={index}
                type="button"
                role={item.kind === "radio" ? "menuitemradio" : "menuitemcheckbox"}
                aria-checked={item.checked}
                data-mi={item.kind}
                data-label={item.label}
                data-testid={item.testId}
                disabled={item.kind === "radio" ? item.disabled : undefined}
                tabIndex={-1}
                className={`${MENU_ROW} ${description ? TALL : ""} ${item.kind === "radio" && item.muted ? "text-muted-foreground! disabled:opacity-100!" : ""}`}
                onPointerEnter={(event) => hover(event)}
                onClick={() => {
                  if (item.kind === "radio") {
                    item.onSelect();
                    close();
                  } else {
                    item.onToggle();
                  }
                }}
              >
                <Icon>{item.icon}</Icon>
                <Label label={item.label} description={description} />
                {item.kind === "radio" && item.trailing && <Trail>{item.trailing}</Trail>}
                {item.checked && (
                  <Trail>
                    <IconCheck />
                  </Trail>
                )}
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
                data-label={item.label}
                data-testid={item.testId}
                disabled={item.disabled}
                tabIndex={-1}
                className={`${MENU_ROW} ${item.destructive ? "text-error focus:text-error" : ""} ${item.description ? TALL : ""}`}
                onPointerEnter={(event) => hover(event)}
                onClick={() => {
                  item.onAction();
                  close();
                }}
              >
                <Icon>{item.icon}</Icon>
                <Label label={item.label} description={item.description} />
                {item.shortcut && <Trail>{item.shortcut}</Trail>}
              </button>
            );
          }
          // Submenú: de acciones (flyout) o de opciones (submenu).
          const open = openSub === item.label;
          const value = item.kind === "submenu" ? item.options.find((option) => option.checked)?.label : undefined;
          return (
            <button
              key={index}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open}
              data-mi="submenu"
              data-label={item.label}
              data-testid={item.testId}
              tabIndex={-1}
              className={MENU_ROW}
              onPointerEnter={(event) => hover(event, item.label)}
              onClick={() => setOpenSub(open ? null : item.label)}
            >
              <Icon>{item.icon}</Icon>
              <span className="truncate">{item.label}</span>
              <Trail>
                {value}
                <IconChevron />
              </Trail>
            </button>
          );
        })}
        {subItem && (subItem.kind === "submenu" || subItem.kind === "flyout") && (
          <div
            ref={sub}
            role="menu"
            aria-label={subItem.label}
            data-submenu
            {...floating(subSpot, "right")}
            style={floatingStyle(subSpot)}
            className={SURFACE}
          >
            {subItem.kind === "submenu"
              ? subItem.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option.checked}
                    data-mi="radio"
                    data-label={option.label}
                    data-testid={`${subItem.testId}-${option.value}`}
                    tabIndex={-1}
                    className={MENU_ROW}
                    onPointerEnter={(event) => hover(event)}
                    onClick={() => {
                      option.onSelect();
                      close();
                    }}
                  >
                    <span className="truncate">{option.label}</span>
                    {option.checked && (
                      <Trail>
                        <IconCheck />
                      </Trail>
                    )}
                  </button>
                ))
              : subItem.options.map((option) => (
                  <button
                    key={option.testId}
                    type="button"
                    role="menuitem"
                    data-mi="action"
                    data-label={option.label}
                    data-testid={option.testId}
                    disabled={option.disabled}
                    tabIndex={-1}
                    className={MENU_ROW}
                    onPointerEnter={(event) => hover(event)}
                    onClick={() => {
                      option.onAction();
                      close();
                    }}
                  >
                    <span className="truncate">{option.label}</span>
                    {option.shortcut && <Trail>{option.shortcut}</Trail>}
                  </button>
                ))}
          </div>
        )}
      </div>
    </>
  );
  return createPortal(menu, document.body);
}
