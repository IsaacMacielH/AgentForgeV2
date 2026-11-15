import { describe, expect, it } from "vitest";
import type { Horario } from "./generated/Horario";
import {
  describeSchedule,
  emptyScheduleForm,
  fromScheduleForm,
  parseHours,
  toScheduleForm,
} from "./schedule";

describe("describeSchedule", () => {
  it("describe los cinco ejemplos", () => {
    // 1. Todos los días a las 09:00
    expect(
      describeSchedule({
        tipo: "diario",
        horas: [{ hora: 9, minuto: 0 }],
      }),
    ).toBe("Todos los días a las 09:00");

    // 2. Todos los días a las 09:00 y a las 18:30
    expect(
      describeSchedule({
        tipo: "diario",
        horas: [
          { hora: 9, minuto: 0 },
          { hora: 18, minuto: 30 },
        ],
      }),
    ).toBe("Todos los días a las 09:00 y a las 18:30");

    // 3. Los lunes y jueves a las 08:30
    expect(
      describeSchedule({
        tipo: "semanal",
        dias: [0, 3],
        horas: [{ hora: 8, minuto: 30 }],
      }),
    ).toBe("Los lunes y jueves a las 08:30");

    // 4. Una vez, el 14/11/2026 a las 10:00
    const date = new Date(2026, 10, 14, 10, 0, 0, 0);
    expect(
      describeSchedule({
        tipo: "una",
        cuando_ms: date.getTime(),
      }),
    ).toBe("Una vez, el 14/11/2026 a las 10:00");

    // 5. Cron: `0 9 * * 1-5`
    expect(
      describeSchedule({
        tipo: "cron",
        expresion: "0 9 * * 1-5",
      }),
    ).toBe("Cron: `0 9 * * 1-5`");
  });
});

describe("parseHours", () => {
  it("lee 9:00", () => {
    expect(parseHours("9:00")).toEqual([{ hora: 9, minuto: 0 }]);
  });

  it("lee 09:00, 18:30", () => {
    expect(parseHours("09:00, 18:30")).toEqual([
      { hora: 9, minuto: 0 },
      { hora: 18, minuto: 30 },
    ]);
  });

  it("devuelve null para 25:00", () => {
    expect(parseHours("25:00")).toBeNull();
  });

  it("devuelve null para 9", () => {
    expect(parseHours("9")).toBeNull();
  });

  it("devuelve null para vacío", () => {
    expect(parseHours("")).toBeNull();
    expect(parseHours("   ")).toBeNull();
  });
});

describe("fromScheduleForm y toScheduleForm", () => {
  it("valida cada tipo correctamente", () => {
    const diario = fromScheduleForm({
      tipo: "diario",
      horas: "09:00",
      dias: [],
      cuando: "",
      cron: "",
    });
    expect(diario).toEqual({
      ok: true,
      horario: { tipo: "diario", horas: [{ hora: 9, minuto: 0 }] },
    });

    const semanal = fromScheduleForm({
      tipo: "semanal",
      horas: "08:30",
      dias: [0, 3],
      cuando: "",
      cron: "",
    });
    expect(semanal).toEqual({
      ok: true,
      horario: {
        tipo: "semanal",
        dias: [0, 3],
        horas: [{ hora: 8, minuto: 30 }],
      },
    });

    const date = new Date(2026, 10, 14, 10, 0, 0, 0);
    const una = fromScheduleForm({
      tipo: "una",
      horas: "",
      dias: [],
      cuando: "2026-11-14T10:00",
      cron: "",
    });
    expect(una).toEqual({
      ok: true,
      horario: { tipo: "una", cuando_ms: date.getTime() },
    });

    const cron = fromScheduleForm({
      tipo: "cron",
      horas: "",
      dias: [],
      cuando: "",
      cron: "0 9 * * 1-5",
    });
    expect(cron).toEqual({
      ok: true,
      horario: { tipo: "cron", expresion: "0 9 * * 1-5" },
    });
  });

  it("da error para casos inválidos", () => {
    // Sin horas (diario y semanal)
    expect(
      fromScheduleForm({
        tipo: "diario",
        horas: "",
        dias: [],
        cuando: "",
        cron: "",
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    expect(
      fromScheduleForm({
        tipo: "semanal",
        horas: "",
        dias: [1],
        cuando: "",
        cron: "",
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    // Semanal sin días
    expect(
      fromScheduleForm({
        tipo: "semanal",
        horas: "09:00",
        dias: [],
        cuando: "",
        cron: "",
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    // «Una vez» sin fecha
    expect(
      fromScheduleForm({
        tipo: "una",
        horas: "",
        dias: [],
        cuando: "",
        cron: "",
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    // Cron vacío
    expect(
      fromScheduleForm({
        tipo: "cron",
        horas: "",
        dias: [],
        cuando: "",
        cron: "",
      }),
    ).toEqual({ ok: false, error: expect.any(String) });
  });

  it("toScheduleForm seguido de fromScheduleForm devuelve el mismo horario", () => {
    const horarios: Horario[] = [
      {
        tipo: "diario",
        horas: [
          { hora: 9, minuto: 0 },
          { hora: 18, minuto: 30 },
        ],
      },
      {
        tipo: "semanal",
        dias: [0, 3],
        horas: [{ hora: 8, minuto: 30 }],
      },
      {
        tipo: "una",
        cuando_ms: new Date(2026, 10, 14, 10, 0, 0, 0).getTime(),
      },
      {
        tipo: "cron",
        expresion: "0 9 * * 1-5",
      },
    ];

    for (const h of horarios) {
      const form = toScheduleForm(h);
      const res = fromScheduleForm(form);
      expect(res).toEqual({ ok: true, horario: h });
    }
  });

  it("emptyScheduleForm es diario a las 09:00", () => {
    const empty = emptyScheduleForm();
    expect(empty.tipo).toBe("diario");
    expect(empty.horas).toBe("09:00");
    const parsed = fromScheduleForm(empty);
    expect(parsed).toEqual({
      ok: true,
      horario: { tipo: "diario", horas: [{ hora: 9, minuto: 0 }] },
    });
  });
});
