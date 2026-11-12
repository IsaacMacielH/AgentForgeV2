// El tema de la ventana (tokens.md, 1). `data-theme` en <html> elige el bloque de variables de
// styles/tokens.css (oscuro o claro); un preset distinto del predeterminado escribe además, en el estilo de
// <html>, las variables que deriva de su fondo, su texto y su acento con las fórmulas de tokens.md, 1.4, y su
// tabla de sintaxis. Se elige en Ajustes → Apariencia: Sistema, Claro u Oscuro, y un preset para cada modo.
// El contraste fuerte de la referencia queda declarado en tokens.css, sin selector (el dueño no lo pidió).
import { useSyncExternalStore } from "react";
import { DEFAULT_PRESET, findPreset, type Mode, type Preset, SYNTAX_TOKENS } from "./presets";

export type { Mode } from "./presets";
export type ThemeMode = "system" | Mode;

export interface ThemeChoice {
  mode: ThemeMode;
  /** El preset de cada modo: con «Sistema» se usa el del que toque. */
  dark: string;
  light: string;
}

/** Oscuro, como se diseñó AgentForge; «Sistema» sigue a Windows. */
export const DEFAULT_THEME: ThemeChoice = { mode: "dark", dark: DEFAULT_PRESET, light: DEFAULT_PRESET };

// ---------- Color (sin DOM: lo prueba Vitest) ----------

type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  let value = hex.trim().replace(/^#/, "");
  if (value.length === 3) value = value.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(value)) throw new Error(`color no válido: ${hex}`);
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as Rgb;
}

export function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

/** `color-mix(in srgb, a p%, b)` entre dos colores opacos: interpolación por canal. */
export function mix(a: string, percent: number, b: string): string {
  const x = parseHex(a);
  const y = parseHex(b);
  const t = percent / 100;
  return toHex([0, 1, 2].map((i) => x[i] * t + y[i] * (1 - t)) as Rgb);
}

/** Luminancia relativa de WCAG 2. */
export function luminance(hex: string): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = parseHex(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Relación de contraste de WCAG 2, de 1 a 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Las proporciones de tokens.md, 1.4, columna de contraste normal: superficies mezcladas con blanco (oscuro) o
 * con casi negro (claro) sobre el fondo, y tonos del texto mezclados con el fondo.
 */
const DARK_SURFACES: Record<string, number> = {
  "--shell": 4,
  "--sidebar": 4,
  "--card": 4.8,
  "--glass": 4.8,
  "--onyx-frame": 2.4,
  "--onyx-well": 4,
  "--onyx-raised": 5.6,
  "--onyx-selected": 9.6,
  "--onyx-key": 11.4,
};
const LIGHT_SURFACES: Record<string, number> = { "--shell": 2, "--sidebar": 2, "--onyx-frame": 2.4 };
const LIGHT_RAISED = ["--card", "--glass", "--onyx-raised", "--onyx-selected", "--onyx-key"];
const TONES: Record<Mode, Record<string, number>> = {
  dark: { "--secondary-foreground": 73, "--muted-foreground": 51, "--placeholder": 37 },
  light: { "--secondary-foreground": 78, "--muted-foreground": 57, "--placeholder": 45 },
};

/** Las variables que puede escribir un preset: se borran todas antes de aplicar otro. */
export const PRESET_VARIABLES = [
  "--background",
  "--foreground",
  "--primary",
  "--primary-foreground",
  "--code-foreground",
  ...Object.keys(DARK_SURFACES),
  ...LIGHT_RAISED,
  ...Object.keys(TONES.dark),
  ...SYNTAX_TOKENS.map((token) => `--syntax-${token}`),
].filter((name, index, all) => all.indexOf(name) === index);

/**
 * El texto sobre el acento (tokens.md, 1.4): blanco si contrasta con el acento al menos tanto como el acento con
 * el fondo (en claro, con casi negro); si no, ese fondo.
 */
export function primaryForeground(primary: string, background: string, mode: Mode): string {
  const dark = mode === "dark" ? background : "#0A0A0C";
  return contrast("#FFFFFF", primary) >= contrast(primary, dark) ? "#FFFFFF" : dark;
}

/** Lo que escribe un preset sobre el tema base de su modo. El predeterminado no escribe nada. */
export function presetVariables(preset: Preset): Record<string, string> {
  if (preset.id === DEFAULT_PRESET) return {};
  const { mode, background: base, foreground: text, primary } = preset;
  const out: Record<string, string> = { "--background": base, "--foreground": text, "--primary": primary };
  if (mode === "dark") {
    for (const [name, percent] of Object.entries(DARK_SURFACES)) out[name] = mix("#ffffff", percent, base);
  } else {
    for (const [name, percent] of Object.entries(LIGHT_SURFACES)) out[name] = mix("#0a0a0c", percent, base);
    for (const name of LIGHT_RAISED) out[name] = mix(base, 30, "#ffffff");
  }
  for (const [name, percent] of Object.entries(TONES[mode])) out[name] = mix(text, percent, base);
  out["--primary-foreground"] = preset.primaryForeground ?? primaryForeground(primary, base, mode);
  if (preset.codeForeground) out["--code-foreground"] = preset.codeForeground;
  preset.syntax?.forEach((color, index) => {
    out[`--syntax-${SYNTAX_TOKENS[index]}`] = color;
  });
  return out;
}

/** El tema base de tokens.css (1.1): lo que hace falta para medir el contraste del predeterminado. */
const BASE: Record<Mode, Record<string, string>> = {
  dark: {
    "--background": "#070708",
    "--foreground": "#FFFFFF",
    "--card": "#131317",
    "--shell": "#111114",
    "--onyx-selected": "#1F1F24",
    "--secondary-foreground": "#BCBDC6",
    "--muted-foreground": "#87888F",
    "--primary": "#2F71E3",
    "--primary-foreground": "#FFFFFF",
  },
  light: {
    "--background": "#FFFFFF",
    "--foreground": "#0A0A0C",
    "--card": "#FFFFFF",
    "--shell": "#FAFAFA",
    "--onyx-selected": "#FFFFFF",
    "--secondary-foreground": "#3F3F46",
    "--muted-foreground": "#71717A",
    "--primary": "#2F75C3",
    "--primary-foreground": "#FFFFFF",
  },
};

/** Los colores de un preset que importan para leer: los derivados o, si no los cambia, los del tema base. */
export function presetPalette(preset: Preset) {
  const vars = presetVariables(preset);
  const pick = (name: string) => vars[name] ?? BASE[preset.mode][name];
  return {
    background: pick("--background"),
    foreground: pick("--foreground"),
    card: pick("--card"),
    shell: pick("--shell"),
    /** El fondo de la conversación elegida en la barra lateral. */
    selected: pick("--onyx-selected"),
    secondaryForeground: pick("--secondary-foreground"),
    mutedForeground: pick("--muted-foreground"),
    primary: pick("--primary"),
    primaryForeground: pick("--primary-foreground"),
  };
}

/** El modo que toca: el elegido o, con «Sistema», el de Windows. */
export function resolveMode(mode: ThemeMode, systemDark: boolean): Mode {
  return mode === "system" ? (systemDark ? "dark" : "light") : mode;
}

export function parseTheme(text: string | null): ThemeChoice {
  try {
    const value = JSON.parse(text ?? "null") as Partial<ThemeChoice> | null;
    const mode = value?.mode === "system" || value?.mode === "light" || value?.mode === "dark" ? value.mode : DEFAULT_THEME.mode;
    return { mode, dark: findPreset("dark", value?.dark).id, light: findPreset("light", value?.light).id };
  } catch {
    return DEFAULT_THEME;
  }
}

// ---------- En la ventana ----------

/** Lo único que hace falta del elemento: sus atributos `data-*` y su estilo. */
interface ThemeRoot {
  dataset: DOMStringMap;
  style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
}

/** Escribe el modo y el preset en <html>. Devuelve el modo que queda. */
export function applyTheme(root: ThemeRoot, choice: ThemeChoice = DEFAULT_THEME, systemDark = true): Mode {
  const mode = resolveMode(choice.mode, systemDark);
  root.dataset.theme = mode;
  root.dataset.contrast = "normal";
  for (const name of PRESET_VARIABLES) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(presetVariables(findPreset(mode, choice[mode])))) {
    root.style.setProperty(name, value);
  }
  return mode;
}

const KEY = "af.tema";
const QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();
let choice: ThemeChoice = DEFAULT_THEME;
let systemDark = true;
let snapshot: { choice: ThemeChoice; mode: Mode } = { choice, mode: "dark" };

function render(root: HTMLElement = document.documentElement) {
  const mode = applyTheme(root, choice, systemDark);
  snapshot = { choice, mode };
  for (const listener of listeners) listener();
}

/** Al arrancar: aplica lo guardado y sigue a Windows si el modo es «Sistema». */
export function startTheme(root: HTMLElement = document.documentElement): void {
  try {
    choice = parseTheme(localStorage.getItem(KEY));
  } catch {
    choice = DEFAULT_THEME;
  }
  const media = window.matchMedia(QUERY);
  systemDark = media.matches;
  media.addEventListener("change", (event) => {
    systemDark = event.matches;
    render(root);
  });
  render(root);
}

export function saveTheme(next: ThemeChoice): void {
  choice = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* sin almacenamiento: vale para esta sesión */
  }
  render();
}

/** Avisa cuando cambian los colores: para lo que no lee CSS, como la terminal. */
export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): { choice: ThemeChoice; mode: Mode } {
  return useSyncExternalStore(onThemeChange, () => snapshot);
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
