// Selector en línea del compositor: la lista que abre un disparador («@», «/», «#», «$») encima del campo.
// No sabe qué pinta ni escucha el teclado: el foco se queda en el campo, que mueve la fila activa y elige
// (patrón combobox con `aria-activedescendant`). Flota como un menú (clase `floating`, superficie de vidrio,
// capa de los menús) y sale con `useLeave`.
import { Fragment, type JSX, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLeave } from "./ui/leave";
import { floating, floatingStyle } from "./ui/Menu";
import { place, transformOrigin } from "./ui/position";
import { ScrollArea } from "./ui/ScrollArea";

/** Una fila del selector. */
export type PickerItem = {
  id: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
  /** Grupo de la fila: al cambiar respecto a la anterior se pinta una cabecera de sección (no es una opción). */
  group?: string;
  /** Pista de argumentos («[instrucciones]»), en mono junto a la etiqueta. */
  hint?: string;
  /** Insignia discreta a la derecha de la fila, como «Terminal». */
  badge?: string;
};

/** Lo más ancho que se pone, aunque el compositor lo sea más. */
const MAX_WIDTH = 480;
/** Alto de una fila, en px. */
const ROW = 32;
/** Alto de una cabecera de grupo, en px. */
const HEADER = 24;
/** Filas a la vista; el resto se desplaza. */
const VISIBLE_ROWS = 8;
/** Lo que miden el borde y el relleno de la superficie, arriba y abajo. */
const CHROME = 10;

/** La misma superficie y la misma capa que `Menu.tsx`. */
const SURFACE =
  "floating fixed z-(--z-menu) flex flex-col overflow-hidden rounded-nux-md border border-glass-border bg-glass p-1 shadow-menu";

type Spot = { x: number; y: number; maxHeight: number; side: "top" | "bottom" | "left" | "right"; origin: string; width: number };

export function InlinePicker(props: {
  /** El elemento sobre el que se coloca: el marco del compositor. */
  anchorRef: RefObject<HTMLElement | null>;
  /** Para `aria-controls` del campo. */
  id: string;
  /** Nombre accesible de la lista: «Archivos», «Comandos»… */
  label: string;
  items: PickerItem[];
  active: number;
  onActive: (index: number) => void;
  onPick: (item: PickerItem) => void;
  /** Lo que se ve sin resultados. */
  emptyText: string;
  /** Mientras se cargan los resultados. */
  loading?: boolean;
}): JSX.Element {
  const { anchorRef, id, label, items, active, onActive, onPick, emptyText, loading = false } = props;
  const root = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);

  // Encima del compositor y alineado a su borde izquierdo, con su ancho hasta 480 px. Se vuelve a colocar
  // cuando cambia lo que mide la lista.
  useLayoutEffect(() => {
    const node = root.current;
    const box = anchorRef.current?.getBoundingClientRect();
    if (!node || !box) return;
    const width = Math.min(box.width, MAX_WIDTH);
    node.style.width = `${width}px`;
    const size = node.getBoundingClientRect();
    const anchor = { x: box.x, y: box.y, width: box.width, height: box.height };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const placed = place(anchor, { width, height: size.height }, viewport, { side: "top", align: "start", offset: 4 });
    const next: Spot = { ...placed, width, origin: transformOrigin(anchor, placed, { width, height: size.height }) };
    setSpot((old) =>
      old && old.x === next.x && old.y === next.y && old.width === next.width && old.maxHeight === next.maxHeight && old.side === next.side
        ? old
        : next,
    );
  }, [anchorRef, items.length, loading]);

  useLeave(root);

  // La fila activa se mantiene a la vista.
  useEffect(() => {
    document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [id, active]);

  // Las cabeceras no son opciones, pero sí cuentan para el alto: la lista enseña VISIBLE_ROWS filas
  // con sus cabeceras a la vista, sin recortarlas.
  const headerCount = items.filter((item, index) => item.group && item.group !== items[index - 1]?.group).length;
  const contentHeight = items.length * ROW + headerCount * HEADER;
  const visibleHeight = ROW * VISIBLE_ROWS + headerCount * HEADER;
  const listHeight = Math.max(
    ROW,
    Math.min(contentHeight, visibleHeight, (spot?.maxHeight ?? Number.POSITIVE_INFINITY) - CHROME),
  );
  const status = items.length > 0 ? null : loading ? "Cargando…" : emptyText;

  const picker = (
    <div
      ref={root}
      data-testid="inline-picker"
      // El foco no sale del campo: pulsar en la lista (una fila, su barra) no se lo quita.
      onMouseDown={(event) => event.preventDefault()}
      {...floating(spot, "top")}
      style={{ ...floatingStyle(spot), width: spot?.width }}
      className={SURFACE}
    >
      <ScrollArea
        id={id}
        role="listbox"
        aria-label={label}
        aria-busy={loading || undefined}
        className="min-h-0"
        viewportClassName="flex flex-col overscroll-contain"
        style={{ maxHeight: listHeight }}
      >
        {items.map((item, index) => {
          const selected = index === active;
          // La cabecera de grupo es un hermano antes de la primera opción del grupo: no entra en
          // los índices, así que active, las flechas y scrollIntoView siguen contando solo opciones.
          const header =
            item.group && item.group !== items[index - 1]?.group ? (
              <div
                role="presentation"
                data-testid="inline-picker-group"
                className="flex h-6 shrink-0 items-center px-2 text-xs tracking-wide text-muted-foreground uppercase"
              >
                {item.group}
              </div>
            ) : null;
          return (
            <Fragment key={item.id}>
              {header}
              {/* biome-ignore lint: el teclado vive en el campo (combobox); la fila se elige con el ratón. */}
              <div
                id={`${id}-${index}`}
                role="option"
                aria-selected={selected}
                data-testid="inline-option"
                onMouseMove={() => {
                  if (!selected) onActive(index);
                }}
                onClick={() => onPick(item)}
                className="flex h-8 shrink-0 cursor-default items-center gap-2 rounded-lg px-2 text-base text-foreground aria-selected:bg-secondary"
              >
                {item.icon && <span className="flex size-4 shrink-0 items-center justify-center text-secondary-foreground">{item.icon}</span>}
                <span className="min-w-0 shrink truncate">{item.label}</span>
                {item.hint && <span className="shrink-0 font-mono text-sm text-muted-foreground">{item.hint}</span>}
                {item.detail && (
                  <span className="ml-auto min-w-0 shrink-[2] truncate pl-2 text-sm text-muted-foreground">{item.detail}</span>
                )}
                {item.badge && (
                  <span className="shrink-0 rounded-full border border-glass-border px-1.5 py-0.5 text-xs text-muted-foreground">
                    {item.badge}
                  </span>
                )}
              </div>
            </Fragment>
          );
        })}
      </ScrollArea>
      {status && (
        <p className="px-2 py-1.5 text-base text-muted-foreground" data-testid="inline-picker-status">
          {status}
        </p>
      )}
    </div>
  );
  return createPortal(picker, document.body);
}
