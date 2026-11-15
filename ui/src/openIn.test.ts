import { describe, expect, it, vi } from "vitest";
import type { Editor } from "./core";
import * as core from "./core";
import { joinRoot, openInMenuItems } from "./openIn";

describe("joinRoot", () => {
  it("une raíz sin barra final y ruta relativa", () => {
    expect(joinRoot("C:\\proyectos\\app", "src/index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
    expect(joinRoot("C:\\proyectos\\app", "src\\index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
  });

  it("une raíz con barra final invertida", () => {
    expect(joinRoot("C:\\proyectos\\app\\", "src/index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
    expect(joinRoot("C:\\proyectos\\app\\", "src\\index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
  });

  it("une raíz con barra normal y barra normal final", () => {
    expect(joinRoot("C:/proyectos/app", "src/index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
    expect(joinRoot("C:/proyectos/app/", "src/index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
  });

  it("elimina barras iniciales de la ruta relativa", () => {
    expect(joinRoot("C:\\proyectos\\app", "/src/index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
    expect(joinRoot("C:\\proyectos\\app", "\\src\\index.ts")).toBe("C:\\proyectos\\app\\src\\index.ts");
  });

  it("gestiona rutas vacías", () => {
    expect(joinRoot("C:\\proyectos\\app", "")).toBe("C:\\proyectos\\app");
    expect(joinRoot("", "src/main.rs")).toBe("src\\main.rs");
  });
});

describe("openInMenuItems", () => {
  it("crea solo la opción del Explorador sin editores", () => {
    const toast = vi.fn();
    const items = openInMenuItems("C:\\repo", [], toast);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "action",
      label: "Explorador de archivos",
      testId: "open-in-explorer",
    });
  });

  it("añade una opción por cada editor instalado", () => {
    const toast = vi.fn();
    const editors: Editor[] = [
      { id: "vscode", nombre: "VS Code" },
      { id: "zed", nombre: "Zed" },
    ];
    const items = openInMenuItems("C:\\repo", editors, toast);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      kind: "action",
      label: "Explorador de archivos",
      testId: "open-in-explorer",
    });
    expect(items[1]).toMatchObject({
      kind: "action",
      label: "VS Code",
      testId: "open-in-vscode",
    });
    expect(items[2]).toMatchObject({
      kind: "action",
      label: "Zed",
      testId: "open-in-zed",
    });
  });

  it("llama a openInExplorer al pulsar Explorador", async () => {
    const spy = vi.spyOn(core, "openInExplorer").mockResolvedValue();
    const toast = vi.fn();
    const items = openInMenuItems("C:\\repo", [], toast);
    if (items[0].kind === "action") {
      items[0].onAction();
    }
    expect(spy).toHaveBeenCalledWith("C:\\repo");
    spy.mockRestore();
  });

  it("llama a openInEditor con línea al pulsar un editor", async () => {
    const spy = vi.spyOn(core, "openInEditor").mockResolvedValue();
    const toast = vi.fn();
    const editors: Editor[] = [{ id: "vscode", nombre: "VS Code" }];
    const items = openInMenuItems("C:\\repo\\file.txt", editors, toast, 42);
    if (items[1].kind === "action") {
      items[1].onAction();
    }
    expect(spy).toHaveBeenCalledWith("vscode", "C:\\repo\\file.txt", 42);
    spy.mockRestore();
  });
});
