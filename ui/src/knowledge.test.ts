import { describe, expect, it } from "vitest";
import type { Conocimiento } from "./generated/Conocimiento";
import { authorLabel, ofType, planProgressOf, planPrompt, preview, todoPrompt } from "./knowledge";

const entry = (id: string, tipo: Conocimiento["tipo"], titulo = id, texto = "", agente: string | null = null): Conocimiento => ({
  id,
  espacio: "e",
  tipo,
  titulo,
  texto,
  hecho: false,
  agente,
  creado_ms: 1,
  actualizado_ms: 1,
});

describe("entradas por tipo", () => {
  it("separa cada tipo y conserva el orden en que llegaron", () => {
    const entries = [entry("n2", "nota"), entry("n1", "nota"), entry("t1", "todo"), entry("p1", "plan"), entry("t2", "todo")];
    expect(ofType(entries, "nota").map((e) => e.id)).toEqual(["n2", "n1"]);
    expect(ofType(entries, "todo").map((e) => e.id)).toEqual(["t1", "t2"]);
    expect(ofType(entries, "plan").map((e) => e.id)).toEqual(["p1"]);
    expect(ofType([], "plan")).toEqual([]);
  });
});

describe("vista previa", () => {
  it("quita el encabezado y salta las líneas vacías", () => {
    expect(preview("\n\n## Decisión **final**\n\nTexto")).toBe("Decisión final");
  });

  it("quita las marcas de lista, de casilla y de enlace", () => {
    expect(preview("- [ ] Revisar `cargo test` en [la CI](https://x.y)")).toBe("Revisar cargo test en la CI");
    expect(preview("1. Primero")).toBe("Primero");
    expect(preview("> citado")).toBe("citado");
  });

  it("un texto vacío o solo con marcas no tiene vista previa", () => {
    expect(preview("")).toBe("");
    expect(preview("   \n\n")).toBe("");
    expect(preview("```\n")).toBe("");
  });

  it("corta a 120 caracteres", () => {
    const long = "a".repeat(300);
    const cut = preview(long);
    expect(cut.length).toBe(120);
    expect(cut.endsWith("…")).toBe(true);
    expect(preview("b".repeat(120))).toBe("b".repeat(120));
  });
});

describe("progreso de un plan", () => {
  it("cuenta las casillas bajo «## Pasos»", () => {
    expect(planProgressOf("# Plan\n\n## Pasos\n- [x] Uno\n- [ ] Dos\n- [X] Tres\n")).toEqual({ done: 2, total: 3 });
  });

  it("cuenta las casillas bajo «## Steps»", () => {
    expect(planProgressOf("## Steps\n\n* [ ] One\n* [x] Two")).toEqual({ done: 1, total: 2 });
  });

  it("sin esa sección no hay progreso", () => {
    expect(planProgressOf("## Contexto\n- [x] Hecho\n- [ ] Por hacer")).toBeNull();
    expect(planProgressOf("")).toBeNull();
  });

  it("las casillas fuera de la sección no cuentan", () => {
    const text = "- [x] Antes\n\n## Pasos\n- [ ] Uno\n- [x] Dos\n\n## Riesgos\n- [x] Después\n- [ ] Otro";
    expect(planProgressOf(text)).toEqual({ done: 1, total: 2 });
  });

  it("una sección sin casillas da cero de cero", () => {
    expect(planProgressOf("## Pasos\nNada todavía")).toEqual({ done: 0, total: 0 });
  });
});

describe("enviar a la conversación", () => {
  it("un todo pide hacer la tarea", () => {
    expect(todoPrompt(entry("t", "todo", "Probar el login"))).toBe("Haz esta tarea del proyecto: Probar el login");
  });

  it("un plan lleva su título y su texto", () => {
    expect(planPrompt(entry("p", "plan", "Migrar", "## Pasos\n- [ ] Uno"))).toBe(
      "Implementa este plan del proyecto, «Migrar»:\n\n## Pasos\n- [ ] Uno",
    );
  });
});

describe("autor", () => {
  it("«Tú» sin agente, y el nombre de la CLI si lo escribió una", () => {
    const name = (id: string) => (id === "claude" ? "Claude Code" : id);
    expect(authorLabel(entry("n", "nota"), name)).toBe("Tú");
    expect(authorLabel(entry("n", "nota", "n", "", "claude"), name)).toBe("Claude Code");
    expect(authorLabel(entry("n", "nota", "n", "", "otra"), name)).toBe("otra");
  });
});
