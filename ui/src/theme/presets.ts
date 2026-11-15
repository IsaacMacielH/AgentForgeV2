// Presets de color (tokens.md, 1.3 y 1.5). Cada uno fija fondo, texto y acento, y trae su tabla de resaltado
// de sintaxis; theme.ts deriva el resto con las fórmulas de 1.4. «Predeterminado» es el tema base de
// tokens.css: no escribe nada. Un preset sin tabla de sintaxis usa la del tema base (la de tokens.css).
// Valores de las tablas de la referencia, leídos el 2026-11-12; los nombres son los de cada esquema de color.

export type Mode = "dark" | "light";

/** Los tokens de sintaxis, en este orden en cada tabla. Cada uno es la variable `--syntax-<token>`. */
export const SYNTAX_TOKENS = [
  "comment",
  "punctuation",
  "property",
  "deleted",
  "inserted",
  "tag",
  "constant",
  "number",
  "string",
  "attr-name",
  "builtin",
  "operator",
  "variable",
  "attr-value",
  "keyword",
  "function",
  "class-name",
  "regex",
] as const;

export type SyntaxTable = readonly string[];

export interface Preset {
  id: string;
  label: string;
  mode: Mode;
  background: string;
  foreground: string;
  primary: string;
  /** El texto sobre el acento, si no se elige por contraste. */
  primaryForeground?: string;
  /** El color del código en línea, si no es el derivado. */
  codeForeground?: string;
  syntax?: SyntaxTable;
}

export const DEFAULT_PRESET = "default";

export const PRESETS: Preset[] = [
  { id: DEFAULT_PRESET, label: "Predeterminado", mode: "dark", background: "#070708", foreground: "#FFFFFF", primary: "#2F71E3" },
  {
    id: "catppuccin",
    label: "Catppuccin",
    mode: "dark",
    background: "#24273A",
    foreground: "#CAD3F5",
    primary: "#C6A0F6",
    syntax: ["#939AB7", "#939AB7", "#8AADF4", "#ED8796", "#A6DA95", "#C6A0F6", "#F5A97F", "#F5A97F", "#A6DA95", "#EED49F", "#ED8796", "#91D7E3", "#CAD3F5", "#A6DA95", "#C6A0F6", "#8AADF4", "#EED49F", "#F5BDE6"],
  },
  {
    id: "dracula",
    label: "Dracula",
    mode: "dark",
    background: "#282A36",
    foreground: "#F8F8F2",
    primary: "#BD93F9",
    syntax: ["#6272A4", "#F8F8F2", "#8BE9FD", "#FF5555", "#50FA7B", "#FF79C6", "#BD93F9", "#BD93F9", "#F1FA8C", "#50FA7B", "#8BE9FD", "#FF79C6", "#F8F8F2", "#F1FA8C", "#FF79C6", "#50FA7B", "#8BE9FD", "#FF5555"],
  },
  {
    id: "gruvbox",
    label: "Gruvbox Material",
    mode: "dark",
    background: "#141617",
    foreground: "#d4be98",
    primary: "#e78a4e",
    primaryForeground: "#141617",
    codeForeground: "#a9b665",
    syntax: ["#7c6f64", "#928374", "#7daea3", "#ea6962", "#a9b665", "#e78a4e", "#d3869b", "#d3869b", "#a9b665", "#d8a657", "#89b482", "#e78a4e", "#d4be98", "#a9b665", "#ea6962", "#a9b665", "#d8a657", "#89b482"],
  },
  {
    id: "monokai",
    label: "Monokai",
    mode: "dark",
    background: "#272822",
    foreground: "#F8F8F2",
    primary: "#F92672",
    syntax: ["#75715E", "#F8F8F2", "#F92672", "#F92672", "#A6E22E", "#F92672", "#AE81FF", "#AE81FF", "#E6DB74", "#A6E22E", "#66D9EF", "#F92672", "#F8F8F2", "#E6DB74", "#F92672", "#A6E22E", "#A6E22E", "#FD971F"],
  },
  {
    id: "one-dark-pro",
    label: "One Dark Pro",
    mode: "dark",
    background: "#282C34",
    foreground: "#ABB2BF",
    primary: "#61AFEF",
    syntax: ["#5C6370", "#ABB2BF", "#E06C75", "#E06C75", "#98C379", "#E06C75", "#D19A66", "#D19A66", "#98C379", "#D19A66", "#E5C07B", "#56B6C2", "#E06C75", "#98C379", "#C678DD", "#61AFEF", "#E5C07B", "#56B6C2"],
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    mode: "dark",
    background: "#1A1B26",
    foreground: "#A9B1D6",
    primary: "#7AA2F7",
    syntax: ["#565F89", "#A9B1D6", "#7AA2F7", "#F7768E", "#9ECE6A", "#F7768E", "#FF9E64", "#FF9E64", "#9ECE6A", "#7AA2F7", "#2AC3DE", "#89DDFF", "#C0CAF5", "#9ECE6A", "#BB9AF7", "#7AA2F7", "#2AC3DE", "#B4F9F8"],
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    mode: "dark",
    background: "#002B36",
    foreground: "#93A1A1",
    primary: "#268BD2",
    syntax: ["#586E75", "#839496", "#268BD2", "#DC322F", "#859900", "#268BD2", "#D33682", "#D33682", "#2AA198", "#586E75", "#B58900", "#859900", "#268BD2", "#2AA198", "#859900", "#268BD2", "#B58900", "#CB4B16"],
  },
  {
    id: "vesper",
    label: "Vesper",
    mode: "dark",
    background: "#101010",
    foreground: "#FFFFFF",
    primary: "#FFC799",
    syntax: ["#7C7C7C", "#A0A0A0", "#FFFFFF", "#F85149", "#99FFE4", "#FFC799", "#FFC799", "#FFC799", "#99FFE4", "#FFC799", "#FFC799", "#FBADFF", "#FFFFFF", "#99FFE4", "#FBADFF", "#FFC799", "#FFC799", "#A0A0A0"],
  },

  { id: DEFAULT_PRESET, label: "Predeterminado", mode: "light", background: "#FFFFFF", foreground: "#0A0A0C", primary: "#2F75C3" },
  {
    id: "catppuccin",
    label: "Catppuccin",
    mode: "light",
    background: "#EAECF0",
    foreground: "#4C4F69",
    primary: "#8839EF",
    syntax: ["#7C7F93", "#7C7F93", "#1E66F5", "#D20F39", "#40A02B", "#8839EF", "#FE640B", "#FE640B", "#40A02B", "#DF8E1D", "#D20F39", "#04A5E5", "#4C4F69", "#40A02B", "#8839EF", "#1E66F5", "#DF8E1D", "#EA76CB"],
  },
  {
    id: "gruvbox",
    label: "Gruvbox Material",
    mode: "light",
    background: "#f9f5d7",
    foreground: "#4f3829",
    primary: "#c35e0a",
    syntax: ["#928374", "#7c6f64", "#45707a", "#c14a4a", "#6c782e", "#c35e0a", "#945e80", "#945e80", "#6c782e", "#b47109", "#4c7a5d", "#c35e0a", "#4f3829", "#6c782e", "#c14a4a", "#6c782e", "#b47109", "#4c7a5d"],
  },
  {
    id: "one-light",
    label: "One Light",
    mode: "light",
    background: "#F5F5F5",
    foreground: "#383A42",
    primary: "#4078F2",
    syntax: ["#A0A1A7", "#383A42", "#E45649", "#E45649", "#449344", "#E45649", "#986801", "#986801", "#449344", "#986801", "#C18401", "#0184BC", "#E45649", "#449344", "#A626A4", "#4078F2", "#C18401", "#0184BC"],
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    mode: "light",
    background: "#FAF4E5",
    foreground: "#435155",
    primary: "#CB4B16",
    syntax: ["#93A1A1", "#657B83", "#268BD2", "#DC322F", "#859900", "#268BD2", "#D33682", "#D33682", "#2AA198", "#93A1A1", "#B58900", "#859900", "#268BD2", "#2AA198", "#859900", "#268BD2", "#B58900", "#CB4B16"],
  },
];

export function presetsFor(mode: Mode): Preset[] {
  return PRESETS.filter((preset) => preset.mode === mode);
}

const IMPORTED_KEY = "af.temas.importados";

/** Lista de presets importados desde archivos de temas de VS Code. */
export function importedPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(IMPORTED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is Preset =>
        Boolean(p) &&
        typeof p === "object" &&
        typeof p.id === "string" &&
        typeof p.label === "string" &&
        (p.mode === "dark" || p.mode === "light") &&
        typeof p.background === "string" &&
        typeof p.foreground === "string" &&
        typeof p.primary === "string",
    );
  } catch {
    return [];
  }
}

/** Guarda la lista de presets importados en el almacenamiento local. */
export function saveImportedPresets(list: Preset[]): void {
  try {
    localStorage.setItem(IMPORTED_KEY, JSON.stringify(list));
  } catch {
    /* sin almacenamiento */
  }
}

/** Todos los presets disponibles: los integrados seguidos de los importados. */
export function allPresets(): Preset[] {
  return [...PRESETS, ...importedPresets()];
}

/** El preset con ese id en ese modo; si no existe, el predeterminado. */
export function findPreset(mode: Mode, id: string | null | undefined): Preset {
  const defaults = presetsFor(mode);
  const all = allPresets().filter((preset) => preset.mode === mode);
  return all.find((preset) => preset.id === id) ?? defaults[0];
}
