import { describe, expect, it } from "vitest";
import type { UsoConversacion } from "./generated/UsoConversacion";
import { contextLevel, contextPercent, formatCost, formatTokens, meterLabel } from "./usage";

const uso = (cambios: Partial<UsoConversacion>): UsoConversacion => ({
  tokens_entrada: 0,
  tokens_salida: 0,
  coste_micro_usd: 0,
  turnos: 0,
  contexto_tokens: null,
  contexto_ventana: null,
  ...cambios,
});

describe("porcentaje del contexto", () => {
  it("es lo ocupado de la ventana, redondeado", () => {
    expect(contextPercent(uso({ contexto_tokens: 401_974, contexto_ventana: 1_000_000 }))).toBe(40);
  });

  it("sin ventana no hay porcentaje", () => {
    expect(contextPercent(uso({ contexto_tokens: 1_000, contexto_ventana: null }))).toBeNull();
  });

  it("sin tokens de contexto no hay porcentaje", () => {
    expect(contextPercent(uso({ contexto_tokens: null, contexto_ventana: 200_000 }))).toBeNull();
  });

  it("con la ventana a 0 no hay porcentaje", () => {
    expect(contextPercent(uso({ contexto_tokens: 1_000, contexto_ventana: 0 }))).toBeNull();
  });

  it("con más tokens que ventana se queda en 100", () => {
    expect(contextPercent(uso({ contexto_tokens: 250_000, contexto_ventana: 200_000 }))).toBe(100);
  });
});

describe("nivel del contexto", () => {
  it("va bien por debajo de 75", () => {
    expect(contextLevel(74)).toBe("ok");
  });

  it("avisa de 75 a 89", () => {
    expect(contextLevel(75)).toBe("warn");
    expect(contextLevel(89)).toBe("warn");
  });

  it("está lleno desde 90", () => {
    expect(contextLevel(90)).toBe("full");
  });
});

describe("tokens", () => {
  it("por debajo de mil, tal cual", () => {
    expect(formatTokens(950)).toBe("950");
  });

  it("los miles con un decimal si son pocos", () => {
    expect(formatTokens(1_234)).toBe("1,2 k");
  });

  it("los miles sin decimales si son muchos", () => {
    expect(formatTokens(401_974)).toBe("402 k");
  });

  it("un millón justo, sin decimales", () => {
    expect(formatTokens(1_000_000)).toBe("1 M");
  });

  it("los millones con un decimal", () => {
    expect(formatTokens(1_250_000)).toBe("1,3 M");
  });
});

describe("coste", () => {
  it("cero es cero", () => {
    expect(formatCost(0)).toBe("0 US$");
  });

  it("menos de un céntimo", () => {
    expect(formatCost(4_000)).toBe("< 0,01 US$");
  });

  it("céntimos con coma decimal", () => {
    expect(formatCost(350_000)).toBe("0,35 US$");
  });

  it("dólares con dos decimales", () => {
    expect(formatCost(12_500_000)).toBe("12,50 US$");
  });
});

describe("texto de la píldora", () => {
  it("con ventana, el porcentaje", () => {
    expect(meterLabel(uso({ contexto_tokens: 401_974, contexto_ventana: 1_000_000 }))).toBe("40 %");
  });

  it("sin ventana, los tokens totales", () => {
    expect(meterLabel(uso({ tokens_entrada: 12, tokens_salida: 5 }))).toBe("17");
    expect(meterLabel(uso({ tokens_entrada: 1_000, tokens_salida: 234, contexto_tokens: 1_234 }))).toBe("1,2 k");
  });
});
