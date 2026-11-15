import type { ServidorMcp } from "./generated/ServidorMcp";

/** El formulario de un servidor, con los pares como texto. */
export type McpForm = {
  id: string;
  nombre: string;
  tipo: "local" | "remoto";
  /** Local: la línea de comando entera, como se escribiría en una terminal. */
  comando: string;
  /** Remoto. */
  url: string;
  /** Variables (local) o cabeceras (remoto): una por línea, `NOMBRE=valor`. */
  pares: string;
  activo: boolean;
  espacio: string | null;
};

function quoteIfNeeded(part: string): string {
  if (part === "" || part.includes(" ") || part.includes("\t")) {
    return `"${part.replace(/"/g, '\\"')}"`;
  }
  return part;
}

export function toForm(server: ServidorMcp): McpForm {
  if (server.transporte.tipo === "local") {
    const parts = [server.transporte.comando, ...server.transporte.args];
    const comando = parts.map(quoteIfNeeded).join(" ");
    const pares = Object.entries(server.transporte.env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    return {
      id: server.id,
      nombre: server.nombre,
      tipo: "local",
      comando,
      url: "",
      pares,
      activo: server.activo,
      espacio: server.espacio,
    };
  }

  const pares = Object.entries(server.transporte.cabeceras)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  return {
    id: server.id,
    nombre: server.nombre,
    tipo: "remoto",
    comando: "",
    url: server.transporte.url,
    pares,
    activo: server.activo,
    espacio: server.espacio,
  };
}

export function emptyForm(): McpForm {
  return {
    id: "",
    nombre: "",
    tipo: "local",
    comando: "",
    url: "",
    pares: "",
    activo: true,
    espacio: null,
  };
}

/** Parte una línea de comando en programa y argumentos, respetando comillas dobles. */
export function splitCommand(line: string): { comando: string; args: string[] } {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;
  let hasToken = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === "\\" && i + 1 < line.length && line[i + 1] === '"') {
      current += '"';
      i++;
      hasToken = true;
    } else if (char === '"') {
      inQuotes = !inQuotes;
      hasToken = true;
    } else if (!inQuotes && (char === " " || char === "\t")) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
    } else {
      current += char;
      hasToken = true;
    }
  }
  if (hasToken) {
    tokens.push(current);
  }

  const [comando = "", ...args] = tokens;
  return { comando, args };
}

/** Lee `NOMBRE=valor` por línea. Devuelve los pares o la primera línea que no se entiende. */
export function parsePairs(
  text: string,
): { ok: true; pairs: Record<string, string> } | { ok: false; line: string } {
  const pairs: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const eq = rawLine.indexOf("=");
    if (eq === -1) {
      return { ok: false, line: rawLine.trim() };
    }
    const key = rawLine.slice(0, eq).trim();
    if (!key) {
      return { ok: false, line: rawLine.trim() };
    }
    const val = rawLine.slice(eq + 1).trim();
    pairs[key] = val;
  }
  return { ok: true, pairs };
}

/** El servidor que se manda al núcleo, o el motivo por el que el formulario no vale (mismas reglas que el núcleo). */
export function fromForm(
  form: McpForm,
): { ok: true; server: ServidorMcp } | { ok: false; error: string } {
  const nombre = form.nombre.trim();
  if (
    nombre.length < 1 ||
    nombre.length > 32 ||
    !/^[a-z0-9_-]+$/.test(nombre)
  ) {
    return {
      ok: false,
      error: "el nombre lleva de 1 a 32 minúsculas, cifras, guiones o guiones bajos",
    };
  }
  if (nombre === "agentforge") {
    return {
      ok: false,
      error: "el nombre agentforge está reservado",
    };
  }

  if (form.tipo === "local") {
    const split = splitCommand(form.comando);
    if (!split.comando || split.comando.trim().length === 0) {
      return { ok: false, error: "falta el comando" };
    }
    if (split.comando.includes("\n") || split.comando.includes("\r")) {
      return { ok: false, error: "el comando no puede tener saltos de línea" };
    }
    if (split.comando.length > 4000) {
      return { ok: false, error: "el comando pasa de 4000 caracteres" };
    }
    if (split.args.length > 50) {
      return { ok: false, error: "no caben más de 50 argumentos" };
    }
    for (const arg of split.args) {
      if (arg.length > 4000) {
        return { ok: false, error: "un argumento pasa de 4000 caracteres" };
      }
    }
    const parsed = parsePairs(form.pares);
    if (!parsed.ok) {
      return {
        ok: false,
        error: "una variable lleva letras, cifras y guiones bajos, y no empieza por cifra",
      };
    }
    for (const [name, val] of Object.entries(parsed.pairs)) {
      if (!name || /^[0-9]/.test(name) || !/^[a-zA-Z0-9_]+$/.test(name)) {
        return {
          ok: false,
          error: "una variable lleva letras, cifras y guiones bajos, y no empieza por cifra",
        };
      }
      if (val.length > 4000) {
        return { ok: false, error: `la variable ${name} pasa de 4000 caracteres` };
      }
    }
    return {
      ok: true,
      server: {
        id: form.id,
        nombre,
        transporte: {
          tipo: "local",
          comando: split.comando,
          args: split.args,
          env: parsed.pairs,
        },
        activo: form.activo,
        espacio: form.espacio,
      },
    };
  }

  const url = form.url.trim();
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return { ok: false, error: "la dirección empieza por http:// o https://" };
  }
  if (/\s/.test(url)) {
    return { ok: false, error: "la dirección no puede tener espacios" };
  }
  if (url.length > 4000) {
    return { ok: false, error: "la dirección pasa de 4000 caracteres" };
  }
  const parsed = parsePairs(form.pares);
  if (!parsed.ok) {
    return {
      ok: false,
      error: "una cabecera lleva letras, cifras y guiones",
    };
  }
  for (const [name, val] of Object.entries(parsed.pairs)) {
    if (!name || !/^[a-zA-Z0-9-]+$/.test(name)) {
      return {
        ok: false,
        error: "una cabecera lleva letras, cifras y guiones",
      };
    }
    if (val.length > 4000) {
      return { ok: false, error: `la cabecera ${name} pasa de 4000 caracteres` };
    }
  }
  return {
    ok: true,
    server: {
      id: form.id,
      nombre,
      transporte: {
        tipo: "remoto",
        url,
        cabeceras: parsed.pairs,
      },
      activo: form.activo,
      espacio: form.espacio,
    },
  };
}

/** A qué CLIs llega: locales a Claude, Codex y OpenCode; remotos solo a Claude. */
export function reaches(server: ServidorMcp): string {
  if (server.transporte.tipo === "remoto") {
    return "Solo a Claude";
  }
  return "Claude, Codex y OpenCode";
}
