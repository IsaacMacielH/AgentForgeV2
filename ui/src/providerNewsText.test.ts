import { describe, expect, it } from "vitest";
import type { NovedadProveedor } from "./generated/NovedadProveedor";
import { providerNewsCount, providerNewsSections, providerNewsSummary } from "./providerNewsText";

function novedad(overrides: Partial<NovedadProveedor> = {}): NovedadProveedor {
  return {
    version_anterior: "2.1.320",
    version_nueva: "2.1.323",
    comandos_nuevos: ["estreno"],
    modos_nuevos: [],
    ...overrides,
  };
}

describe("providerNewsText", () => {
  it("sin novedades no hay resumen ni conteo", () => {
    expect(providerNewsCount(null)).toBe(0);
    expect(providerNewsCount(undefined)).toBe(0);
    expect(providerNewsSummary({ nombre: "Claude", novedad: null })).toBeNull();
  });

  it("resume el conteo de comandos y modos con la versión nueva", () => {
    const news = novedad({ comandos_nuevos: ["estreno", "otra"], modos_nuevos: ["plan"] });
    expect(providerNewsCount(news)).toBe(3);
    expect(providerNewsSummary({ nombre: "Claude", novedad: news })).toBe(
      "Claude 2.1.323: 3 novedades en /",
    );
  });

  it("una sola novedad va en singular", () => {
    expect(providerNewsSummary({ nombre: "Codex", novedad: novedad({ modos_nuevos: ["plan"] }) })).toBe(
      "Codex 2.1.323: 2 novedades en /",
    );
    expect(
      providerNewsSummary({
        nombre: "Codex",
        novedad: novedad({ comandos_nuevos: [], modos_nuevos: ["plan"] }),
      }),
    ).toBe("Codex 2.1.323: 1 novedad en /");
  });

  it("las secciones del panel llevan la barra y omiten las vacías", () => {
    expect(providerNewsSections(novedad({ modos_nuevos: ["plan", "revisor"] }))).toEqual([
      { titulo: "Comandos nuevos", items: ["/estreno"] },
      { titulo: "Modos nuevos", items: ["plan", "revisor"] },
    ]);
    expect(providerNewsSections(novedad({ comandos_nuevos: [] }))).toEqual([]);
  });
});
