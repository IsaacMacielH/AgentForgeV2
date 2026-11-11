// Foco atrapado en diálogos y en el selector rápido (interactions.md, «Foco y teclado»).

/** Lo que recibe el foco con Tab. */
export const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * A qué elemento va Tab (o Mayúsculas+Tab) desde `current` dentro de `count` elementos: da la vuelta en los
 * extremos. Desde fuera (−1) entra por el primero, o por el último hacia atrás.
 */
export function trapTab(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (current < 0) return backwards ? count - 1 : 0;
  return backwards ? (current - 1 + count) % count : (current + 1) % count;
}

/** Los elementos con los que se puede interactuar dentro de `root`, en orden de Tab. */
export function tabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (element) => !element.closest("[inert]") && element.getClientRects().length > 0,
  );
}
