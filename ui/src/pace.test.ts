import { describe, expect, it } from "vitest";
import type { LimiteUso } from "./generated/LimiteUso";
import { paceOf, paceText, resetsIn } from "./pace";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;
const FIVE_HOURS = 5 * HOUR;

function limite(fields: Partial<LimiteUso>): LimiteUso {
  return {
    etiqueta: "5 horas",
    usado_pct: 30,
    reinicia_ms: NOW + FIVE_HOURS / 2,
    alcanzado: false,
    ventana_ms: FIVE_HOURS,
    ...fields,
  };
}

describe("paceOf", () => {
  it("a mitad de una ventana de 5 h, con el 30 % va holgado", () => {
    expect(paceOf(limite({ usado_pct: 30 }), NOW)).toEqual({ expected: 50, state: "ok" });
  });

  it("a mitad, con el 45 % llega justo", () => {
    expect(paceOf(limite({ usado_pct: 45 }), NOW)).toEqual({ expected: 50, state: "tight" });
  });

  it("a mitad, con el 60 % se agota antes del reinicio", () => {
    expect(paceOf(limite({ usado_pct: 60 }), NOW)).toEqual({ expected: 50, state: "over" });
  });

  it("con el 2 % de la ventana transcurrido aún no dice nada", () => {
    expect(paceOf(limite({ reinicia_ms: NOW + FIVE_HOURS * 0.98 }), NOW)).toBeNull();
  });

  it("sin la duración de la ventana no hay ritmo", () => {
    expect(paceOf(limite({ ventana_ms: null }), NOW)).toBeNull();
  });

  it("una ventana que ya se reinició no tiene ritmo", () => {
    expect(paceOf(limite({ reinicia_ms: NOW - MINUTE }), NOW)).toBeNull();
  });

  it("sin porcentaje o sin reinicio no hay ritmo", () => {
    expect(paceOf(limite({ usado_pct: null }), NOW)).toBeNull();
    expect(paceOf(limite({ reinicia_ms: null }), NOW)).toBeNull();
  });

  it("si falta más de lo que dura la ventana, no hay ritmo", () => {
    expect(paceOf(limite({ reinicia_ms: NOW + FIVE_HOURS + HOUR }), NOW)).toBeNull();
  });
});

describe("resetsIn", () => {
  it("en minutos", () => {
    expect(resetsIn(limite({ reinicia_ms: NOW + 25 * MINUTE }), NOW)).toBe("en 25 min");
  });

  it("en horas y minutos", () => {
    expect(resetsIn(limite({ reinicia_ms: NOW + 2 * HOUR + 10 * MINUTE }), NOW)).toBe("en 2 h 10 min");
    expect(resetsIn(limite({ reinicia_ms: NOW + 3 * HOUR }), NOW)).toBe("en 3 h");
  });

  it("en días y horas", () => {
    expect(resetsIn(limite({ reinicia_ms: NOW + 3 * DAY + 4 * HOUR + 5 * MINUTE }), NOW)).toBe("en 3 d 4 h");
    expect(resetsIn(limite({ reinicia_ms: NOW + 2 * DAY }), NOW)).toBe("en 2 d");
  });

  it("en menos de un minuto", () => {
    expect(resetsIn(limite({ reinicia_ms: NOW + 30_000 }), NOW)).toBe("en menos de un minuto");
  });

  it("sin fecha de reinicio no dice nada", () => {
    expect(resetsIn(limite({ reinicia_ms: null }), NOW)).toBeNull();
  });
});

describe("paceText", () => {
  it("una frase por estado", () => {
    expect(paceText({ expected: 50, state: "ok" })).toBe("Vas holgado");
    expect(paceText({ expected: 50, state: "tight" })).toBe("Vas justo");
    expect(paceText({ expected: 50, state: "over" })).toBe("A este ritmo se agota antes de reiniciarse");
  });
});
