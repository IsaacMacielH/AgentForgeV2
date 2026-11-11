import { describe, expect, it } from "vitest";
import { ago } from "./when";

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
