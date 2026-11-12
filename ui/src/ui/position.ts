// Dónde va algo que flota junto a su disparador (menú, desplegable, tooltip): del lado pedido si cabe, del
// contrario si no, y siempre dentro de la ventana con un margen. Sin DOM: lo prueba Vitest.

export type Rect = { x: number; y: number; width: number; height: number };
export type Side = "bottom" | "top" | "right" | "left";
export type Align = "start" | "center" | "end";

export type Placement = { x: number; y: number; side: Side; maxHeight: number };

/** El margen con el borde de la ventana: la altura máxima es la disponible menos 16 (interactions.md). */
export const VIEWPORT_MARGIN = 8;

const opposite: Record<Side, Side> = { bottom: "top", top: "bottom", right: "left", left: "right" };

export function place(
  anchor: Rect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  { side = "bottom", align = "start", offset = 4 }: { side?: Side; align?: Align; offset?: number } = {},
): Placement {
  const margin = VIEWPORT_MARGIN;
  const vertical = side === "bottom" || side === "top";
  // Lo que cabe a cada lado del disparador.
  const room: Record<Side, number> = {
    bottom: viewport.height - (anchor.y + anchor.height) - offset - margin,
    top: anchor.y - offset - margin,
    right: viewport.width - (anchor.x + anchor.width) - offset - margin,
    left: anchor.x - offset - margin,
  };
  const need = vertical ? size.height : size.width;
  const chosen = room[side] >= need || room[side] >= room[opposite[side]] ? side : opposite[side];

  const along = (start: number, length: number, extent: number, limit: number) => {
    const raw = align === "start" ? start : align === "end" ? start + length - extent : start + (length - extent) / 2;
    return Math.min(Math.max(raw, margin), Math.max(margin, limit - extent - margin));
  };

  let x: number;
  let y: number;
  if (chosen === "bottom" || chosen === "top") {
    x = along(anchor.x, anchor.width, size.width, viewport.width);
    const height = Math.min(size.height, Math.max(0, room[chosen]));
    y = chosen === "bottom" ? anchor.y + anchor.height + offset : anchor.y - offset - height;
    return { x, y, side: chosen, maxHeight: Math.max(0, room[chosen]) };
  }
  y = along(anchor.y, anchor.height, size.height, viewport.height);
  x = chosen === "right" ? anchor.x + anchor.width + offset : anchor.x - offset - size.width;
  return { x, y, side: chosen, maxHeight: Math.max(0, viewport.height - 2 * margin) };
}

/**
 * El origen de la transformación de lo que flota: el punto de su borde que mira al disparador, a la altura de
 * su centro (motion.md, `--transform-origin`). Así un menú crece desde el botón que lo abre.
 */
export function transformOrigin(anchor: Rect, at: { x: number; y: number; side: Side }, size: { width: number; height: number }): string {
  const clamp = (value: number, max: number) => Math.round(Math.min(Math.max(value, 0), Math.max(0, max)));
  const x = clamp(anchor.x + anchor.width / 2 - at.x, size.width);
  const y = clamp(anchor.y + anchor.height / 2 - at.y, size.height);
  switch (at.side) {
    case "bottom":
      return `${x}px 0px`;
    case "top":
      return `${x}px 100%`;
    case "right":
      return `0px ${y}px`;
    case "left":
      return `100% ${y}px`;
  }
}
