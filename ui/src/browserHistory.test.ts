import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addVisit,
  loadVisits,
  removeVisit,
  saveVisits,
  stepZoom,
  suggestVisits,
  type Visit,
  VISITS_LIMIT,
} from "./browserHistory";

const store: Record<string, string> = {};

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

const visit = (url: string, title = url, at = 0): Visit => ({ url, title, at });

describe("visitas", () => {
  it("no duplica una dirección y sube la repetida arriba", () => {
    let visits = addVisit([], visit("http://a/", "A", 1));
    visits = addVisit(visits, visit("http://b/", "B", 2));
    visits = addVisit(visits, visit("http://a/", "A nueva", 3));
    expect(visits).toEqual([visit("http://a/", "A nueva", 3), visit("http://b/", "B", 2)]);
  });

  it("no guarda about:blank", () => {
    const visits = [visit("http://a/")];
    expect(addVisit(visits, visit("about:blank"))).toEqual(visits);
  });

  it("corta a VISITS_LIMIT y olvida la más antigua", () => {
    let visits: Visit[] = [];
    for (let n = 0; n < VISITS_LIMIT + 5; n++) visits = addVisit(visits, visit(`http://x/${n}`, "", n));
    expect(visits).toHaveLength(VISITS_LIMIT);
    expect(visits[0].url).toBe(`http://x/${VISITS_LIMIT + 4}`);
    expect(visits.some((other) => other.url === "http://x/0")).toBe(false);
  });

  it("quita una dirección", () => {
    const visits = [visit("http://a/"), visit("http://b/")];
    expect(removeVisit(visits, "http://a/")).toEqual([visit("http://b/")]);
  });

  it("se guardan por proyecto y sobreviven a datos rotos", () => {
    saveVisits("e1", [visit("http://a/", "A", 1)]);
    saveVisits("e2", [visit("http://b/", "B", 2)]);
    expect(loadVisits("e1")).toEqual([visit("http://a/", "A", 1)]);
    expect(loadVisits("e2")).toEqual([visit("http://b/", "B", 2)]);
    expect(loadVisits("e3")).toEqual([]);
    expect(store["af.navegador.visitas.e1"]).toBeDefined();
    store["af.navegador.visitas.e1"] = "{roto";
    expect(loadVisits("e1")).toEqual([]);
    store["af.navegador.visitas.e1"] = JSON.stringify([visit("http://a/"), { url: 3 }, null]);
    expect(loadVisits("e1")).toEqual([visit("http://a/")]);
  });

  it("sin almacenamiento no falla", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("sin acceso");
      },
      setItem: () => {
        throw new Error("sin acceso");
      },
    });
    expect(loadVisits("e1")).toEqual([]);
    expect(() => saveVisits("e1", [visit("http://a/")])).not.toThrow();
  });
});

describe("sugerencias", () => {
  const visits = [
    visit("http://localhost:3000/dos", "La dos"),
    visit("http://localhost:3000/", "Página de inicio"),
    visit("https://ejemplo.com/canción", "Música"),
  ];

  it("busca por dirección", () => {
    expect(suggestVisits(visits, "ejemplo").map((v) => v.title)).toEqual(["Música"]);
  });

  it("busca por título", () => {
    expect(suggestVisits(visits, "LA DOS").map((v) => v.title)).toEqual(["La dos"]);
  });

  it("no distingue acentos", () => {
    expect(suggestVisits(visits, "pagina").map((v) => v.title)).toEqual(["Página de inicio"]);
    expect(suggestVisits(visits, "musica").map((v) => v.title)).toEqual(["Música"]);
    expect(suggestVisits(visits, "cancion").map((v) => v.title)).toEqual(["Música"]);
  });

  it("devuelve como mucho 6, y con texto vacío las más recientes", () => {
    const many = Array.from({ length: 10 }, (_, n) => visit(`http://x/${n}`, `Página ${n}`));
    expect(suggestVisits(many, "página")).toHaveLength(6);
    expect(suggestVisits(many, "").map((v) => v.url)).toEqual(many.slice(0, 6).map((v) => v.url));
    expect(suggestVisits(many, "nada")).toEqual([]);
  });
});

describe("zoom", () => {
  it("sube y baja por los pasos", () => {
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(67, -1)).toBe(50);
    expect(stepZoom(175, 1)).toBe(200);
  });

  it("no se sale de los extremos", () => {
    expect(stepZoom(200, 1)).toBe(200);
    expect(stepZoom(50, -1)).toBe(50);
    expect(stepZoom(300, 1)).toBe(200);
    expect(stepZoom(10, -1)).toBe(50);
  });

  it("desde un valor fuera de la lista va al paso más cercano en esa dirección", () => {
    expect(stepZoom(105, 1)).toBe(110);
    expect(stepZoom(105, -1)).toBe(100);
    expect(stepZoom(60, 1)).toBe(67);
    expect(stepZoom(60, -1)).toBe(50);
  });
});
