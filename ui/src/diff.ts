// Lee un diff unificado de Git (el texto de `get_diff`) y lo convierte en archivos, bloques y líneas con sus
// números de antes y de después (fase OC-18). Lógica pura: el panel de cambios solo pinta lo que sale de aquí.

export type DiffLine = {
  kind: "add" | "del" | "ctx";
  /** Número en el archivo de antes; `null` en una línea añadida. */
  oldLine: number | null;
  /** Número en el archivo de después; `null` en una línea borrada. */
  newLine: number | null;
  text: string;
};
export type DiffHunk = { header: string; lines: DiffLine[] };
export type DiffFile = {
  /** La ruta de después; si se borró, la de antes. */
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  /** Solo con `renamed`. */
  oldPath?: string;
  binary: boolean;
  hunks: DiffHunk[];
  added: number;
  removed: number;
};

/** Los escapes de una letra que Git usa en las rutas entre comillas. */
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", '"': '"', "\\": "\\", a: "\x07", b: "\b", f: "\f", r: "\r", v: "\v" };

/** Quita las comillas de una ruta de Git y deshace sus escapes (`\"`, `\\`, `\t` y octales UTF-8). */
function unquote(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) return raw;
  const chars = Array.from(raw.slice(1, -1));
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (char !== "\\" || index + 1 >= chars.length) {
      bytes.push(...encoder.encode(char));
      continue;
    }
    const next = chars[index + 1];
    const octal = chars.slice(index + 1, index + 4).join("");
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(Number.parseInt(octal, 8));
      index += 3;
      continue;
    }
    bytes.push(...encoder.encode(ESCAPES[next] ?? next));
    index += 1;
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** La ruta de una línea `--- a/x` o `+++ b/y`; `null` con `/dev/null`. */
function markerPath(rest: string): string | null {
  const value = unquote(rest.replace(/\t.*$/, "").trim());
  if (value === "/dev/null") return null;
  return value.replace(/^[ab]\//, "");
}

/** Las dos rutas de `diff --git a/x b/y`, con o sin comillas. */
function gitPaths(rest: string): [string, string] | null {
  const quoted = /^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/.exec(rest);
  if (quoted && (rest.startsWith('"') || rest.endsWith('"'))) {
    return [unquote(quoted[1]).replace(/^a\//, ""), unquote(quoted[2]).replace(/^b\//, "")];
  }
  // Sin comillas, la ruta puede tener espacios: se parte por « b/» donde las dos mitades coinciden.
  if (!rest.startsWith("a/")) return null;
  const body = rest.slice(2);
  const half = (body.length - 3) / 2;
  if (Number.isInteger(half) && body.slice(half, half + 3) === " b/" && body.slice(0, half) === body.slice(half + 3)) {
    return [body.slice(0, half), body.slice(half + 3)];
  }
  const split = body.lastIndexOf(" b/");
  if (split < 0) return null;
  return [body.slice(0, split), body.slice(split + 3)];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/** Lee un diff unificado de Git. Lo que no entiende lo ignora, sin lanzar. */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldNumber = 0;
  let newNumber = 0;
  let oldName: string | null = null;

  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;

    if (line.startsWith("diff --git ")) {
      const paths = gitPaths(line.slice("diff --git ".length));
      hunk = null;
      oldName = paths ? paths[0] : null;
      file = {
        path: paths ? paths[1] : "",
        status: "modified",
        binary: false,
        hunks: [],
        added: 0,
        removed: 0,
      };
      files.push(file);
      continue;
    }
    if (!file) continue;

    if (hunk) {
      const sign = line[0];
      if (sign === "+") {
        hunk.lines.push({ kind: "add", oldLine: null, newLine: newNumber++, text: line.slice(1) });
        file.added++;
        continue;
      }
      if (sign === "-") {
        hunk.lines.push({ kind: "del", oldLine: oldNumber++, newLine: null, text: line.slice(1) });
        file.removed++;
        continue;
      }
      if (sign === " ") {
        hunk.lines.push({ kind: "ctx", oldLine: oldNumber++, newLine: newNumber++, text: line.slice(1) });
        continue;
      }
      if (sign === "\\") continue;
    }

    const header = HUNK.exec(line);
    if (header) {
      oldNumber = Number(header[1]);
      newNumber = Number(header[2]);
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (hunk && line === "") continue;
    hunk = null;

    if (line.startsWith("new file mode")) {
      file.status = "added";
    } else if (line.startsWith("deleted file mode")) {
      file.status = "deleted";
      if (oldName) file.path = oldName;
    } else if (line.startsWith("rename from ")) {
      file.status = "renamed";
      file.oldPath = unquote(line.slice("rename from ".length));
    } else if (line.startsWith("rename to ")) {
      file.status = "renamed";
      file.path = unquote(line.slice("rename to ".length));
    } else if (line.startsWith("Binary files ") && line.endsWith(" differ")) {
      file.binary = true;
    } else if (line.startsWith("--- ")) {
      const path = markerPath(line.slice(4));
      if (path === null) file.status = "added";
      else oldName = path;
    } else if (line.startsWith("+++ ")) {
      const path = markerPath(line.slice(4));
      if (path === null) {
        file.status = "deleted";
        if (oldName) file.path = oldName;
      } else {
        file.path = path;
      }
    }
  }

  return files.filter((candidate) => candidate.path !== "");
}
