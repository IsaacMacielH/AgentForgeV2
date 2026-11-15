import { describe, expect, it } from "vitest";
import type { DetalleGitHub } from "./generated/DetalleGitHub";
import type { ItemGitHub } from "./generated/ItemGitHub";
import { filterItems, issueDraft, stateLabel } from "./github";

describe("github", () => {
  const items: ItemGitHub[] = [
    {
      numero: 12,
      titulo: "La barra lateral se corta",
      estado: "OPEN",
      autor: "ana",
      actualizado: "2026-11-15T10:00:00Z",
      url: "https://github.com/acme/widgets/issues/12",
      borrador: false,
      rama: null,
      base: null,
    },
    {
      numero: 13,
      titulo: "Configuración de autenticación",
      estado: "CLOSED",
      autor: "carlos",
      actualizado: "2026-11-15T11:00:00Z",
      url: "https://github.com/acme/widgets/issues/13",
      borrador: false,
      rama: null,
      base: null,
    },
    {
      numero: 8,
      titulo: "Nueva función de búsqueda",
      estado: "MERGED",
      autor: "ángel",
      actualizado: "2026-11-15T09:00:00Z",
      url: "https://github.com/acme/widgets/pull/8",
      borrador: false,
      rama: "feature-busqueda",
      base: "main",
    },
  ];

  describe("filterItems", () => {
    it("con query vacía o solo espacios devuelve todos", () => {
      expect(filterItems(items, "")).toEqual(items);
      expect(filterItems(items, "   ")).toEqual(items);
    });

    it("filtra por número con y sin almohadilla", () => {
      expect(filterItems(items, "12")).toEqual([items[0]]);
      expect(filterItems(items, "#12")).toEqual([items[0]]);
      expect(filterItems(items, "1")).toEqual([items[0], items[1]]);
    });

    it("filtra por título ignorando mayúsculas y acentos", () => {
      expect(filterItems(items, "BARRA")).toEqual([items[0]]);
      expect(filterItems(items, "autenticacion")).toEqual([items[1]]);
      expect(filterItems(items, "AUTENTICACIÓN")).toEqual([items[1]]);
      expect(filterItems(items, "busqueda")).toEqual([items[2]]);
      expect(filterItems(items, "BÚSQUEDA")).toEqual([items[2]]);
    });

    it("filtra por autor ignorando mayúsculas y acentos", () => {
      expect(filterItems(items, "ANA")).toEqual([items[0]]);
      expect(filterItems(items, "angel")).toEqual([items[2]]);
      expect(filterItems(items, "ÁNGEL")).toEqual([items[2]]);
    });

    it("devuelve array vacío si nada coincide", () => {
      expect(filterItems(items, "inexistente")).toEqual([]);
    });
  });

  describe("stateLabel", () => {
    it("traduce los tres estados conocidos", () => {
      expect(stateLabel("OPEN")).toBe("Abierta");
      expect(stateLabel("CLOSED")).toBe("Cerrada");
      expect(stateLabel("MERGED")).toBe("Fusionada");
    });

    it("soporta minúsculas", () => {
      expect(stateLabel("open")).toBe("Abierta");
      expect(stateLabel("closed")).toBe("Cerrada");
      expect(stateLabel("merged")).toBe("Fusionada");
    });

    it("deja pasar lo desconocido tal cual", () => {
      expect(stateLabel("DRAFT")).toBe("DRAFT");
      expect(stateLabel("desconocido")).toBe("desconocido");
    });
  });

  describe("issueDraft", () => {
    const detalle: DetalleGitHub = {
      numero: 12,
      titulo: "La barra lateral se corta",
      cuerpo: "Se corta en 640 px.",
      estado: "OPEN",
      autor: "ana",
      url: "https://github.com/acme/widgets/issues/12",
      comentarios: 2,
      rama: null,
      base: null,
    };

    it("produce el bloque exacto con cuerpo", () => {
      const esperado = `<issue-de-github numero="12" repositorio="acme/widgets">
Título: La barra lateral se corta
Estado: OPEN
Autor: ana
URL: https://github.com/acme/widgets/issues/12

Se corta en 640 px.
</issue-de-github>`;
      expect(issueDraft("acme/widgets", detalle)).toBe(esperado);
    });

    it("produce el bloque exacto con el cuerpo vacío", () => {
      const detalleVacio: DetalleGitHub = {
        ...detalle,
        cuerpo: "",
      };
      const esperado = `<issue-de-github numero="12" repositorio="acme/widgets">
Título: La barra lateral se corta
Estado: OPEN
Autor: ana
URL: https://github.com/acme/widgets/issues/12
</issue-de-github>`;
      expect(issueDraft("acme/widgets", detalleVacio)).toBe(esperado);
    });

    it("produce el bloque exacto con cuerpo de solo espacios", () => {
      const detalleEspacios: DetalleGitHub = {
        ...detalle,
        cuerpo: "   \n\n  ",
      };
      const esperado = `<issue-de-github numero="12" repositorio="acme/widgets">
Título: La barra lateral se corta
Estado: OPEN
Autor: ana
URL: https://github.com/acme/widgets/issues/12
</issue-de-github>`;
      expect(issueDraft("acme/widgets", detalleEspacios)).toBe(esperado);
    });
  });
});
