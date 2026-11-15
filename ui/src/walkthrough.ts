import type { DiffFile, DiffHunk } from "./diff";

/** El archivo reducido al rango de líneas de después, con 3 de contexto a cada lado. */
export function sliceFile(file: DiffFile, from: number, to: number): DiffFile {
  const newHunks: DiffHunk[] = [];
  let added = 0;
  let removed = 0;

  for (const hunk of file.hunks) {
    let firstIndex = -1;
    let lastIndex = -1;

    for (let i = 0; i < hunk.lines.length; i++) {
      const line = hunk.lines[i];
      if (line.newLine !== null && line.newLine >= from && line.newLine <= to) {
        if (firstIndex === -1) {
          firstIndex = i;
        }
        lastIndex = i;
      }
    }

    if (firstIndex !== -1 && lastIndex !== -1) {
      const startIndex = Math.max(0, firstIndex - 3);
      const endIndex = Math.min(hunk.lines.length - 1, lastIndex + 3);
      const slicedLines = hunk.lines.slice(startIndex, endIndex + 1);

      for (const line of slicedLines) {
        if (line.kind === "add") added++;
        else if (line.kind === "del") removed++;
      }

      newHunks.push({
        header: hunk.header,
        lines: slicedLines,
      });
    }
  }

  if (newHunks.length === 0) {
    return {
      ...file,
      hunks: [],
      added: 0,
      removed: 0,
    };
  }

  return {
    ...file,
    hunks: newHunks,
    added,
    removed,
  };
}

/** Las rutas del diff que ninguna parada cubre, para comprobar el dato del núcleo. */
export function uncovered(paths: readonly string[], covered: readonly string[]): string[] {
  const coveredSet = new Set(covered);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const path of paths) {
    if (!coveredSet.has(path) && !seen.has(path)) {
      seen.add(path);
      result.push(path);
    }
  }

  return result;
}
