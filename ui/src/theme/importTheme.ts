import { DEFAULT_PRESET, findPreset, type Preset, SYNTAX_TOKENS } from "./presets";
import { contrast, luminance } from "./theme";

export const MAX_THEME_BYTES = 512 * 1024;

const SYNTAX_SCOPES: Record<(typeof SYNTAX_TOKENS)[number], readonly string[]> = {
  comment: ["comment"],
  punctuation: ["punctuation"],
  property: ["variable.other.property", "support.type.property-name", "meta.property-name"],
  deleted: ["markup.deleted"],
  inserted: ["markup.inserted"],
  tag: ["entity.name.tag"],
  constant: ["constant.language", "constant"],
  number: ["constant.numeric"],
  string: ["string"],
  "attr-name": ["entity.other.attribute-name"],
  builtin: ["support.function", "support.type"],
  operator: ["keyword.operator"],
  variable: ["variable"],
  "attr-value": ["string.quoted", "string"],
  keyword: ["keyword", "storage.type", "storage"],
  function: ["entity.name.function"],
  "class-name": ["entity.name.type", "entity.name.class"],
  regex: ["string.regexp"],
};

/** Quita comentarios `//` y `/* *\x2F` y comas finales de un JSON con comentarios, sin tocar lo que hay dentro de las cadenas. */
export function stripJsonc(text: string): string {
  let result = "";
  let inString = false;
  let escaped = false;
  let lastCommaPos = -1;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (inString) {
      result += char;
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      escaped = false;
      lastCommaPos = -1;
      result += char;
      continue;
    }

    // Comentario de línea: //
    if (char === "/" && next === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") {
        i++;
      }
      if (i < text.length) {
        result += text[i];
      }
      continue;
    }

    // Comentario de bloque: /* ... */
    if (char === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") result += "\n";
        i++;
      }
      if (i < text.length) {
        i++; // salta '*' (el bucle incrementará '/')
      }
      continue;
    }

    // Rastro de coma final
    if (char === ",") {
      lastCommaPos = result.length;
      result += char;
      continue;
    }

    if (char === "}" || char === "]") {
      if (lastCommaPos !== -1) {
        result = result.substring(0, lastCommaPos) + " " + result.substring(lastCommaPos + 1);
        lastCommaPos = -1;
      }
      result += char;
      continue;
    }

    // Espacios en blanco no limpian lastCommaPos
    if (char === " " || char === "\t" || char === "\n" || char === "\r") {
      result += char;
      continue;
    }

    // Cualquier otro carácter limpia lastCommaPos
    lastCommaPos = -1;
    result += char;
  }

  return result;
}

/** Un color de VS Code (`#rgb`, `#rrggbb`, `#rrggbbaa`) como `#rrggbb` en minúsculas; `null` si no es un color así. */
export function normalizeColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) {
    return s.toLowerCase();
  }
  if (/^#[0-9a-f]{8}$/i.test(s)) {
    return s.slice(0, 7).toLowerCase();
  }
  return null;
}

function getRuleScopes(rule: unknown): string[] {
  if (!rule || typeof rule !== "object") return [];
  const scope = (rule as { scope?: unknown }).scope;
  if (typeof scope === "string") {
    return scope.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(scope)) {
    const list: string[] = [];
    for (const item of scope) {
      if (typeof item === "string") {
        list.push(...item.split(",").map((s) => s.trim()).filter(Boolean));
      }
    }
    return list;
  }
  return [];
}

function getRuleForeground(rule: unknown): string | null {
  if (!rule || typeof rule !== "object") return null;
  const settings = (rule as { settings?: unknown }).settings;
  if (!settings || typeof settings !== "object") return null;
  return normalizeColor((settings as { foreground?: unknown }).foreground);
}

/** Convierte el contenido de un tema de VS Code en un preset. `fileName` da el nombre si el tema no lo trae. */
export function importVsCodeTheme(
  text: string,
  fileName: string,
): { ok: true; preset: Preset } | { ok: false; error: string } {
  if (new TextEncoder().encode(text).length > MAX_THEME_BYTES) {
    return { ok: false, error: "El archivo es demasiado grande." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonc(text));
  } catch {
    return { ok: false, error: "No es un archivo JSON de tema." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "No es un archivo JSON de tema." };
  }

  const themeObj = parsed as Record<string, unknown>;

  if ("include" in themeObj && Boolean(themeObj.include)) {
    return {
      ok: false,
      error: 'Este tema depende de otro archivo: en VS Code, ejecuta "Developer: Generate Color Theme From Current Settings" e importa el resultado.',
    };
  }

  const colors =
    themeObj.colors && typeof themeObj.colors === "object" && !Array.isArray(themeObj.colors)
      ? (themeObj.colors as Record<string, unknown>)
      : {};

  const background = normalizeColor(colors["editor.background"]);
  const foreground = normalizeColor(colors["editor.foreground"]) ?? normalizeColor(colors["foreground"]);

  if (!background || !foreground) {
    return { ok: false, error: "El tema no dice su color de fondo o de texto." };
  }

  if (contrast(foreground, background) < 4.5) {
    return { ok: false, error: "El texto de este tema no se lee bien sobre su fondo." };
  }

  const rawType = typeof themeObj.type === "string" ? themeObj.type.toLowerCase().trim() : "";
  let mode: "dark" | "light";
  if (rawType === "light") {
    mode = "light";
  } else if (rawType === "dark" || rawType === "hc-black") {
    mode = "dark";
  } else {
    mode = luminance(background) > 0.5 ? "light" : "dark";
  }

  let primary =
    normalizeColor(colors["button.background"]) ??
    normalizeColor(colors["focusBorder"]) ??
    normalizeColor(colors["activityBarBadge.background"]);

  if (!primary) {
    primary = findPreset(mode, DEFAULT_PRESET).primary;
  }

  let rawName = typeof themeObj.name === "string" ? themeObj.name.trim() : "";
  if (!rawName) {
    const baseName = fileName.split(/[/\\]/).pop() ?? fileName;
    rawName = baseName.replace(/\.[^.]+$/, "");
  }
  const label = (rawName || "Tema").slice(0, 40);

  const slug = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const id = `importado-${slug || "tema"}`;

  const tokenColorsList: unknown[] = Array.isArray(themeObj.tokenColors) ? themeObj.tokenColors : [];

  const syntax: string[] = [];
  for (const token of SYNTAX_TOKENS) {
    const targetScopes = SYNTAX_SCOPES[token];
    let color: string | null = null;

    for (const target of targetScopes) {
      for (const rule of tokenColorsList) {
        const ruleScopes = getRuleScopes(rule);
        const matches = ruleScopes.some((s) => s === target || s.split(/\s+/).includes(target));
        if (matches) {
          const fg = getRuleForeground(rule);
          if (fg) {
            color = fg;
            break;
          }
        }
      }
      if (color) break;
    }

    syntax.push(color ?? foreground);
  }

  const preset: Preset = {
    id,
    label,
    mode,
    background,
    foreground,
    primary,
    syntax,
  };

  return { ok: true, preset };
}
