import { describe, expect, it } from "vitest";
import { age, ago } from "./when";

describe("cuándo", () => {
  const now = 10 * 24 * 3_600_000;

  it("dice el tiempo en la unidad más grande que cabe", () => {
    expect(ago(now - 5_000, now)).toBe("ahora");
    expect(ago(now - 3 * 60_000, now)).toBe("hace 3 min");
    expect(ago(now - 2 * 3_600_000, now)).toBe("hace 2 h");
    expect(ago(now - 5 * 24 * 3_600_000, now)).toBe("hace 5 d");
  });

  it("un reloj adelantado no da tiempos negativos", () => {
    expect(ago(now + 60_000, now)).toBe("ahora");
  });
});

describe("antigüedad en la barra lateral", () => {
  const day = 24 * 3_600_000;
  const now = 1000 * day;

  it("usa la unidad más grande que cabe, sin «hace»", () => {
    expect(age(now - 30_000, now)).toBe("ahora");
    expect(age(now - 3 * 60_000, now)).toBe("3 min");
    expect(age(now - 19 * 3_600_000, now)).toBe("19 h");
    expect(age(now - 27 * day, now)).toBe("27 d");
    expect(age(now - 30 * day, now)).toBe("1 mes");
    expect(age(now - 75 * day, now)).toBe("2 meses");
    expect(age(now - 365 * day, now)).toBe("1 año");
    expect(age(now - 800 * day, now)).toBe("2 años");
  });

  it("un reloj adelantado no da tiempos negativos", () => {
    expect(age(now + 60_000, now)).toBe("ahora");
  });
});
