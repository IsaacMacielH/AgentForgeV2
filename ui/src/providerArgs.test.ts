import { describe, expect, it } from "vitest";
import { joinArgs, mensajeSinArgumentos, providerArgsFor, splitArgs } from "./providerArgs";

describe("splitArgs", () => {
  it("parte por espacios y por líneas", () => {
    expect(splitArgs("--fallback-model haiku")).toEqual(["--fallback-model", "haiku"]);
    expect(splitArgs("--uno\n--dos\t--tres")).toEqual(["--uno", "--dos", "--tres"]);
    expect(splitArgs("  ")).toEqual([]);
    expect(splitArgs("")).toEqual([]);
  });

  it("respeta las comillas dobles y las simples", () => {
    expect(splitArgs('-c personality="pragmatic"')).toEqual(["-c", "personality=pragmatic"]);
    expect(splitArgs("--define 'hola mundo'")).toEqual(["--define", "hola mundo"]);
    expect(splitArgs('--frase "di \\"hola\\""')).toEqual(["--frase", 'di "hola"']);
  });

  it("no escapa la barra invertida fuera de comillas (rutas de Windows)", () => {
    expect(splitArgs("--config C:\\turnos\\c.json")).toEqual([
      "--config",
      "C:\\turnos\\c.json",
    ]);
  });

  it("una comilla sin cerrar se queda con el resto", () => {
    expect(splitArgs('--frase "sin cerrar')).toEqual(["--frase", "sin cerrar"]);
  });
});

describe("joinArgs", () => {
  it("une uno por línea y entrecomilla lo que hace falta", () => {
    expect(joinArgs(["--fallback-model", "haiku"])).toBe("--fallback-model\nhaiku");
    expect(joinArgs(['di "hola"'])).toBe('"di \\"hola\\""');
    expect(joinArgs([])).toBe("");
  });

  it("es la inversa de splitArgs", () => {
    const casos = [
      ["-c", "personality=pragmatic"],
      ["--config", "C:\\turnos\\c.json"],
      ["di \"hola\"", "otro token"],
      [""],
    ];
    for (const caso of casos) {
      expect(splitArgs(joinArgs(caso))).toEqual(caso);
    }
  });
});

describe("providerArgsFor", () => {
  const lista = [
    { proveedor: "claude", espacio: null, argumentos: ["--global"] },
    { proveedor: "claude", espacio: "e-1", argumentos: ["--proyecto"] },
    { proveedor: "codex", espacio: null, argumentos: ["-c", "personality=pragmatic"] },
  ];

  it("busca por proveedor y ámbito", () => {
    expect(providerArgsFor(lista, "claude", null)).toEqual(["--global"]);
    expect(providerArgsFor(lista, "claude", "e-1")).toEqual(["--proyecto"]);
    expect(providerArgsFor(lista, "codex", null)).toEqual(["-c", "personality=pragmatic"]);
    expect(providerArgsFor(lista, "codex", "e-1")).toEqual([]);
    expect(providerArgsFor(lista, "opencode", null)).toEqual([]);
  });
});

describe("mensajeSinArgumentos", () => {
  it("solo agy y Openference no admiten", () => {
    expect(mensajeSinArgumentos("agy")).toContain("Agy no admite");
    expect(mensajeSinArgumentos("openference")).toContain("Openference se configura");
    expect(mensajeSinArgumentos("claude")).toBeNull();
  });
});