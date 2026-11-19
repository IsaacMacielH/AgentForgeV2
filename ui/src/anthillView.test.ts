import { describe, expect, it } from "vitest";
import type { HiloVista } from "./generated/HiloVista";
import type { Vista } from "./generated/Vista";
import { STALE_GAP, agoLabel, estadoLabel, gravedadLabel, isStale, statusLine, tipoLabel, tramosOf } from "./anthillView";

const HACE = 1_000_000;

/** La vista fija que publica el narrador de `fake-agent`, tal cual (AH-20a). */
const vista = (): Vista => ({
  hasta_seq: 12,
  actualizado_ms: HACE,
  objetivo: { titulo: "Prueba", linea: "lo que pidió el usuario" },
  resumen: "Vista de prueba: un hilo con su tramo, una atención, un hito y un riesgo.",
  hilos: [
    {
      id: "hilo-1",
      titulo: "Primer hilo",
      objetivo: "hacer la prueba",
      ahora: "espera",
      estado: "activo",
      tramos: ["tramo-1"],
    },
  ],
  tramos: [
    {
      id: "tramo-1",
      titulo: "Tramo de prueba",
      responsables: ["parser"],
      estado: "activo",
      nota: "publicó su encargo",
      refs: [{ seq: 1, sin_verificar: false }],
    },
  ],
  atencion: [
    {
      id: "at-1",
      tipo: "aviso",
      gravedad: "baja",
      titulo: "Aviso de prueba",
      por_que: "para verlo pintado",
      refs: [{ miembro: "coordinator", sin_verificar: false }],
    },
  ],
  hitos: [{ id: "hito-1", texto: "Hito de prueba", refs: [{ seq: 1, sin_verificar: false }] }],
  riesgos: [{ id: "riesgo-1", texto: "Riesgo de prueba", refs: [{ miembro: "coordinator", sin_verificar: false }] }],
});

describe("agoLabel", () => {
  it("menos de un minuto, en segundos", () => {
    expect(agoLabel(HACE - 30_000, HACE)).toBe("hace 30 s");
    expect(agoLabel(HACE, HACE)).toBe("hace 0 s");
    // Del futuro, nada raro: 0.
    expect(agoLabel(HACE + 5_000, HACE)).toBe("hace 0 s");
  });

  it("minutos y horas, redondeando hacia abajo", () => {
    expect(agoLabel(HACE - 5 * 60_000, HACE)).toBe("hace 5 min");
    expect(agoLabel(HACE - 2 * 3_600_000, HACE)).toBe("hace 2 h");
    expect(agoLabel(HACE - (2 * 3_600_000 + 30 * 60_000), HACE)).toBe("hace 2 h");
    expect(agoLabel(HACE - 3 * 24 * 3_600_000, HACE)).toBe("hace 3 d");
  });
});

describe("statusLine", () => {
  it("dice hasta qué mensaje leyó y hace cuánto", () => {
    expect(statusLine(vista(), HACE)).toBe("Leyó hasta el #12 · hace 0 s");
    expect(statusLine(vista(), HACE + 3 * 60_000)).toBe("Leyó hasta el #12 · hace 3 min");
  });
});

describe("isStale", () => {
  it("justo en el límite: diez mensajes de ventaja sí, nueve no", () => {
    expect(isStale(vista(), 12 + STALE_GAP)).toBe(true);
    expect(isStale(vista(), 12 + STALE_GAP - 1)).toBe(false);
    expect(STALE_GAP).toBe(10);
  });

  it("al día no está atrasado", () => {
    expect(isStale(vista(), 12)).toBe(false);
    expect(isStale(vista(), 0)).toBe(false);
  });
});

describe("tramosOf", () => {
  const hilo = (ids: string[]): HiloVista => ({
    id: "hilo",
    titulo: "Hilo",
    objetivo: "objetivo",
    ahora: "ahora",
    estado: "activo",
    tramos: ids,
  });

  it("los tramos del hilo, en su orden", () => {
    const v = vista();
    v.tramos.push({ ...v.tramos[0], id: "tramo-2" });
    const propios = tramosOf(v, hilo(["tramo-2", "tramo-1"]));
    expect(propios.map((tramo) => tramo.id)).toEqual(["tramo-2", "tramo-1"]);
  });

  it("un id que no está, no se pinta", () => {
    const propios = tramosOf(vista(), hilo(["tramo-1", "no-está"]));
    expect(propios.map((tramo) => tramo.id)).toEqual(["tramo-1"]);
    expect(tramosOf(vista(), hilo(["ninguno"]))).toEqual([]);
    expect(tramosOf(vista(), hilo([]))).toEqual([]);
  });
});

describe("las etiquetas de la vista", () => {
  it("cada estado, completo", () => {
    expect(estadoLabel("en_cola")).toBe("En cola");
    expect(estadoLabel("activo")).toBe("Activo");
    expect(estadoLabel("bloqueado")).toBe("Bloqueado");
    expect(estadoLabel("revision")).toBe("Revisión");
    expect(estadoLabel("hecho")).toBe("Hecho");
    expect(estadoLabel("fallido")).toBe("Fallido");
  });

  it("cada tipo de atención, completo", () => {
    expect(tipoLabel("decision")).toBe("Decisión");
    expect(tipoLabel("fallo")).toBe("Fallo");
    expect(tipoLabel("revision")).toBe("Revisión");
    expect(tipoLabel("atasco")).toBe("Atasco");
    expect(tipoLabel("cuota")).toBe("Cuota");
    expect(tipoLabel("error")).toBe("Error");
    expect(tipoLabel("aviso")).toBe("Aviso");
  });

  it("cada gravedad, completa", () => {
    expect(gravedadLabel("alta")).toBe("Alta");
    expect(gravedadLabel("media")).toBe("Media");
    expect(gravedadLabel("baja")).toBe("Baja");
  });
});
