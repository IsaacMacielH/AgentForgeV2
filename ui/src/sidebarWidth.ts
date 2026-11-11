// El ancho de la barra lateral: 275 px por defecto, y lo que se arrastre o se mueva con las flechas
// (se recuerda). Como en la referencia, nunca deja menos de 309 px al contenido (inventory.md, 1).

export const SIDEBAR_DEFAULT = 275;
/** ~estimado: la referencia no dice sus límites (interactions.md, «Redimensionado»). */
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 480;
/** Lo que siempre queda para el contenido. */
const CONTENT_MIN = 309;
/** Un paso de las flechas; con Mayúsculas, cuatro. */
export const SIDEBAR_STEP = 8;

const KEY = "af.sidebar.ancho";

/** El ancho pedido, dentro de sus límites. */
export function clampWidth(width: number): number {
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

/** El ancho que se dibuja en una ventana de `viewport` px: puede quedar por debajo del mínimo si no cabe. */
export function shownWidth(width: number, viewport: number): number {
  return Math.min(clampWidth(width), Math.max(0, viewport - CONTENT_MIN));
}

export function loadWidth(): number {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return Number.isFinite(saved) && saved > 0 ? clampWidth(saved) : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

export function saveWidth(width: number) {
  try {
    localStorage.setItem(KEY, String(clampWidth(width)));
  } catch {
    // Sin almacenamiento: no se recuerda.
  }
}
