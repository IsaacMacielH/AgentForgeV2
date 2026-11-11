import { describe, expect, it } from "vitest";
import { clampWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, shownWidth } from "./sidebarWidth";

describe("ancho de la barra lateral", () => {
  it("se queda entre sus límites", () => {
    expect(clampWidth(SIDEBAR_DEFAULT)).toBe(275);
    expect(clampWidth(50)).toBe(SIDEBAR_MIN);
    expect(clampWidth(2000)).toBe(SIDEBAR_MAX);
    expect(clampWidth(300.4)).toBe(300);
  });

  it("deja siempre 309 px al contenido, aunque eso la estreche por debajo del mínimo", () => {
    expect(shownWidth(275, 1536)).toBe(275);
    expect(shownWidth(275, 500)).toBe(191);
    expect(shownWidth(275, 200)).toBe(0);
  });
});
