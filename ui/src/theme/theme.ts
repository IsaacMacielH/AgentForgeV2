// El tema de la ventana: data-theme y data-contrast en <html>, que eligen el bloque de variables de
// styles/tokens.css. Por ahora solo hay oscuro con contraste normal; el claro, el fuerte y los presets
// llegan con Ajustes → Apariencia (fase 6).

export type Theme = "dark" | "light";
export type Contrast = "normal" | "strong";

export interface ThemeChoice {
  theme: Theme;
  contrast: Contrast;
}

export const DEFAULT_THEME: ThemeChoice = { theme: "dark", contrast: "normal" };

/** Lo único que hace falta del elemento: sus atributos `data-*`. */
interface ThemeRoot {
  dataset: DOMStringMap;
}

export function applyTheme(root: ThemeRoot, choice: ThemeChoice = DEFAULT_THEME): void {
  root.dataset.theme = choice.theme;
  root.dataset.contrast = choice.contrast;
}

/**
 * El color de una variable del tema, en la forma clásica que entiende cualquier consumidor (hexadecimal,
 * o rgba con comas si es translúcido). Hace falta para lo que no lee CSS, como la terminal: el lienzo 2D
 * normaliza `color-mix()`, la sintaxis con barra y los nombres.
 */
export function themeColor(name: `--${string}`, root: Element = document.documentElement): string {
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  const context = document.createElement("canvas").getContext("2d");
  if (!context || value === "") return value;
  context.fillStyle = value;
  return context.fillStyle;
}
