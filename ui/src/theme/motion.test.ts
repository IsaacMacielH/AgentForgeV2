import { describe, expect, it } from "vitest";
import { motionValue, parseMotion } from "./motion";

describe("reducir movimiento", () => {
  it("sigue al sistema si no se ha elegido nada", () => {
    expect(parseMotion(null)).toBe("system");
    expect(parseMotion("cualquiera")).toBe("system");
    expect(parseMotion("reduce")).toBe("reduce");
  });

  it("reduce si lo pide el ajuste o si lo pide Windows", () => {
    expect(motionValue("system", false)).toBe("full");
    expect(motionValue("system", true)).toBe("reduce");
    expect(motionValue("reduce", false)).toBe("reduce");
    expect(motionValue("reduce", true)).toBe("reduce");
  });
});
