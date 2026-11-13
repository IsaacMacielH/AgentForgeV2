import { describe, expect, it } from "vitest";
import type { EstadoPaso } from "./generated/EstadoPaso";
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";
import type { PasoPlan } from "./generated/PasoPlan";
import { currentPlan, planFinished, planProgress } from "./plan";

const paso = (texto: string, estado: EstadoPaso): PasoPlan => ({ texto, estado });

const agente = (id: string, partes: Parte[]): Mensaje => ({
  id,
  parent_id: null,
  autor: { tipo: "agente", proveedor: "claude", modelo: "m" },
  partes,
  creado_ms: 1,
  uso: null,
});

const usuario = (id: string, texto: string): Mensaje => ({
  id,
  parent_id: null,
  autor: { tipo: "usuario" },
  partes: [{ tipo: "text", texto }],
  creado_ms: 1,
  uso: null,
});

describe("currentPlan", () => {
  it("sin mensajes no hay plan", () => {
    expect(currentPlan([])).toBeNull();
  });

  it("toma el plan del último mensaje de agente", () => {
    const pasos = [paso("Leer", "hecho"), paso("Escribir", "en_curso")];
    const messages = [
      usuario("u1", "plan"),
      agente("a1", [{ tipo: "text", texto: "Voy" }, { tipo: "plan", pasos }]),
      usuario("u2", "sigue"),
    ];
    expect(currentPlan(messages)).toEqual(pasos);
  });

  it("si el último mensaje de agente no tiene plan, no vale el de uno anterior", () => {
    const messages = [
      usuario("u1", "plan"),
      agente("a1", [{ tipo: "plan", pasos: [paso("Leer", "hecho")] }]),
      usuario("u2", "hola"),
      agente("a2", [{ tipo: "text", texto: "Turno 2." }]),
    ];
    expect(currentPlan(messages)).toBeNull();
  });

  it("un plan vacío es como no tenerlo", () => {
    expect(currentPlan([agente("a1", [{ tipo: "plan", pasos: [] }])])).toBeNull();
  });
});

describe("planProgress", () => {
  it("cuenta los hechos y el activo es el primero en curso", () => {
    const pasos = [
      paso("Uno", "hecho"),
      paso("Dos", "pendiente"),
      paso("Tres", "en_curso"),
      paso("Cuatro", "hecho"),
      paso("Cinco", "en_curso"),
    ];
    expect(planProgress(pasos)).toEqual({ done: 2, total: 5, active: pasos[2] });
  });

  it("sin ninguno en curso, el activo es el primer pendiente", () => {
    const pasos = [paso("Uno", "hecho"), paso("Dos", "pendiente"), paso("Tres", "pendiente")];
    expect(planProgress(pasos)).toEqual({ done: 1, total: 3, active: pasos[1] });
  });

  it("con todo hecho no hay activo", () => {
    const pasos = [paso("Uno", "hecho"), paso("Dos", "hecho")];
    expect(planProgress(pasos)).toEqual({ done: 2, total: 2, active: null });
  });
});

describe("planFinished", () => {
  it("solo si todos están hechos", () => {
    expect(planFinished([paso("Uno", "hecho"), paso("Dos", "hecho")])).toBe(true);
    expect(planFinished([paso("Uno", "hecho"), paso("Dos", "en_curso")])).toBe(false);
    expect(planFinished([paso("Uno", "pendiente")])).toBe(false);
  });
});
