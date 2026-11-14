import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "./diff";

const lines = (...rows: string[]) => rows.join("\n");

describe("parseUnifiedDiff", () => {
  it("lee un archivo modificado con dos bloques y numera cada línea", () => {
    const text = lines(
      "diff --git a/src/app.ts b/src/app.ts",
      "index 1111111..2222222 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -1,3 +1,3 @@ function uno() {",
      " uno",
      "-dos",
      "+DOS",
      " tres",
      "@@ -10,2 +10,3 @@",
      " diez",
      "+nueva",
      " once",
      "",
    );
    const [file] = parseUnifiedDiff(text);
    expect(file.path).toBe("src/app.ts");
    expect(file.status).toBe("modified");
    expect(file.binary).toBe(false);
    expect(file.added).toBe(2);
    expect(file.removed).toBe(1);
    expect(file.hunks).toHaveLength(2);
    expect(file.hunks[0].header).toBe("@@ -1,3 +1,3 @@ function uno() {");
    expect(file.hunks[0].lines).toEqual([
      { kind: "ctx", oldLine: 1, newLine: 1, text: "uno" },
      { kind: "del", oldLine: 2, newLine: null, text: "dos" },
      { kind: "add", oldLine: null, newLine: 2, text: "DOS" },
      { kind: "ctx", oldLine: 3, newLine: 3, text: "tres" },
    ]);
    expect(file.hunks[1].lines).toEqual([
      { kind: "ctx", oldLine: 10, newLine: 10, text: "diez" },
      { kind: "add", oldLine: null, newLine: 11, text: "nueva" },
      { kind: "ctx", oldLine: 11, newLine: 12, text: "once" },
    ]);
  });

  it("lee un archivo nuevo", () => {
    const text = lines(
      "diff --git a/nuevo.txt b/nuevo.txt",
      "new file mode 100644",
      "index 0000000..3333333",
      "--- /dev/null",
      "+++ b/nuevo.txt",
      "@@ -0,0 +1,2 @@",
      "+hola",
      "+adiós",
      "\\ No newline at end of file",
    );
    const [file] = parseUnifiedDiff(text);
    expect(file).toMatchObject({ path: "nuevo.txt", status: "added", added: 2, removed: 0 });
    expect(file.hunks[0].lines.map((line) => line.newLine)).toEqual([1, 2]);
    expect(file.hunks[0].lines.map((line) => line.oldLine)).toEqual([null, null]);
  });

  it("lee un archivo borrado con la ruta de antes", () => {
    const text = lines(
      "diff --git a/viejo.txt b/viejo.txt",
      "deleted file mode 100644",
      "index 4444444..0000000",
      "--- a/viejo.txt",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-adiós",
    );
    const [file] = parseUnifiedDiff(text);
    expect(file).toMatchObject({ path: "viejo.txt", status: "deleted", added: 0, removed: 1 });
    expect(file.hunks[0].lines).toEqual([{ kind: "del", oldLine: 1, newLine: null, text: "adiós" }]);
  });

  it("lee un renombrado sin cambios", () => {
    const text = lines(
      "diff --git a/antes.txt b/despues.txt",
      "similarity index 100%",
      "rename from antes.txt",
      "rename to despues.txt",
    );
    expect(parseUnifiedDiff(text)).toEqual([
      { path: "despues.txt", status: "renamed", oldPath: "antes.txt", binary: false, hunks: [], added: 0, removed: 0 },
    ]);
  });

  it("marca un archivo binario y no le da líneas", () => {
    const text = lines(
      "diff --git a/logo.png b/logo.png",
      "index 5555555..6666666 100644",
      "Binary files a/logo.png and b/logo.png differ",
    );
    const [file] = parseUnifiedDiff(text);
    expect(file).toMatchObject({ path: "logo.png", status: "modified", binary: true, hunks: [] });
  });

  it("lee una ruta con espacios y acentos entre comillas", () => {
    const text = lines(
      'diff --git "a/mis notas/canci\\303\\263n.txt" "b/mis notas/canci\\303\\263n.txt"',
      "index 7777777..8888888 100644",
      '--- "a/mis notas/canci\\303\\263n.txt"',
      '+++ "b/mis notas/canci\\303\\263n.txt"',
      "@@ -1 +1 @@",
      "-la",
      "+lá",
    );
    const [file] = parseUnifiedDiff(text);
    expect(file.path).toBe("mis notas/canción.txt");
    expect(file.added).toBe(1);
    expect(file.removed).toBe(1);
  });

  it("lee varios archivos seguidos", () => {
    const text = lines(
      "diff --git a/a.txt b/a.txt",
      "--- a/a.txt",
      "+++ b/a.txt",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "diff --git a/b.txt b/b.txt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/b.txt",
      "@@ -0,0 +1 @@",
      "+--- no es una cabecera",
    );
    const files = parseUnifiedDiff(text);
    expect(files.map((file) => [file.path, file.status])).toEqual([
      ["a.txt", "modified"],
      ["b.txt", "added"],
    ]);
    expect(files[1].hunks[0].lines[0].text).toBe("--- no es una cabecera");
  });

  it("devuelve una lista vacía con texto vacío", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
  });

  it("ignora la basura sin lanzar", () => {
    expect(parseUnifiedDiff("esto no es un diff\n@@ raro @@\n+++\n---\n\\")).toEqual([]);
    expect(() => parseUnifiedDiff("diff --git\n@@ -x +y @@\n+a")).not.toThrow();
  });
});
