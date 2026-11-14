import { describe, expect, it } from "vitest";
import type { EstadoObjetivo } from "./generated/EstadoObjetivo";
import type { Objetivo } from "./generated/Objetivo";
import { canResume, goalBudgetText, goalLabel, goalTone, parseBudget } from "./goals";

const objetivo = (cambios: Partial<Objetivo>): Objetivo => ({
  texto: "Que pasen los tests",
  estado: "activo",
  presupuesto_tokens: null,
  tokens_usados: 0,
  continuaciones: 0,
  max_continuaciones: 10,
  atascos: 0,
  fallos_auditoria: 0,
  auditando: false,
  nota: null,
  creado_ms: 1,
  ...cambios,
});

const estados: EstadoObjetivo[] = ["activo", "pausado", "bloqueado", "sin_presupuesto", "cumplido"];

describe("rótulo del objetivo", () => {
  it("dice el estado", () => {
    expect(estados.map((estado) => goalLabel(objetivo({ estado })))).toEqual([
      "En marcha",
      "Pausado",
      "Bloqueado",
      "Sin presupuesto",
      "Cumplido",
    ]);
  });

  it("evaluando gana a en marcha", () => {
    expect(goalLabel(objetivo({ estado: "activo", auditando: true }))).toBe("Evaluando…");
  });

  it("auditando no cambia los demás estados", () => {
    expect(estados.slice(1).map((estado) => goalLabel(objetivo({ estado, auditando: true })))).toEqual([
      "Pausado",
      "Bloqueado",
      "Sin presupuesto",
      "Cumplido",
    ]);
  });
});

describe("tono del objetivo", () => {
  it("info en marcha, ok cumplido y warn en las paradas", () => {
    expect(estados.map((estado) => goalTone(objetivo({ estado })))).toEqual(["info", "warn", "warn", "warn", "ok"]);
  });

  it("evaluando también es info", () => {
    expect(goalTone(objetivo({ estado: "activo", auditando: true }))).toBe("info");
  });

  it("auditando no cambia el tono de los demás estados", () => {
    expect(estados.slice(1).map((estado) => goalTone(objetivo({ estado, auditando: true })))).toEqual([
      "warn",
      "warn",
      "warn",
      "ok",
    ]);
  });
});

describe("reanudar", () => {
  it("se puede en pausado y bloqueado, no en marcha ni cumplido", () => {
    expect(estados.map((estado) => canResume(objetivo({ estado })))).toEqual([false, true, true, true, false]);
  });

  it("sin presupuesto se puede si los tokens no llegan al tope", () => {
    expect(canResume(objetivo({ estado: "sin_presupuesto", presupuesto_tokens: 2_000, tokens_usados: 1_999 }))).toBe(
      true,
    );
  });

  it("con el presupuesto agotado no se puede", () => {
    expect(canResume(objetivo({ estado: "sin_presupuesto", presupuesto_tokens: 2_000, tokens_usados: 2_000 }))).toBe(
      false,
    );
    expect(canResume(objetivo({ estado: "sin_presupuesto", presupuesto_tokens: 2_000, tokens_usados: 5_000 }))).toBe(
      false,
    );
  });

  it("pausado con el presupuesto agotado sí se puede: lo decide el núcleo", () => {
    expect(canResume(objetivo({ estado: "pausado", presupuesto_tokens: 2_000, tokens_usados: 5_000 }))).toBe(true);
  });
});

describe("texto del presupuesto", () => {
  it("con tope dice lo usado y el tope", () => {
    expect(goalBudgetText(objetivo({ tokens_usados: 12_000, presupuesto_tokens: 200_000 }))).toBe(
      "12 k de 200 k tokens",
    );
  });

  it("sin tope dice solo lo usado", () => {
    expect(goalBudgetText(objetivo({ tokens_usados: 12_000, presupuesto_tokens: null }))).toBe("12 k tokens");
  });
});

describe("leer el presupuesto", () => {
  it("vacío es sin tope", () => {
    expect(parseBudget("")).toEqual({ ok: true, value: null });
    expect(parseBudget("   ")).toEqual({ ok: true, value: null });
  });

  it("un entero es el tope", () => {
    expect(parseBudget("1000")).toEqual({ ok: true, value: 1000 });
    expect(parseBudget(" 1000 ")).toEqual({ ok: true, value: 1000 });
  });

  it("0 es un error", () => {
    expect(parseBudget("0").ok).toBe(false);
  });

  it("un decimal es un error", () => {
    expect(parseBudget("1.5").ok).toBe(false);
  });

  it("un texto es un error", () => {
    const resultado = parseBudget("abc");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.error).not.toBe("");
  });
});
