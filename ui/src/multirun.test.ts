import { describe, expect, it } from "vitest";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { initialLanes, launchProblem, MAX_LANES, toRequest, type LaneDraft } from "./multirun";

const provider = (id: string, over: Partial<ProviderInfo> = {}): ProviderInfo => ({
  id,
  nombre: id.toUpperCase(),
  letra: id[0],
  color: "#000",
  estado: "disponible",
  detalle: null,
  login: null,
  aviso: null,
  tarjetas: true,
  informa_limites: false,
  modelos: [{ id: "a", nombre: "Modelo A", esfuerzos: [], esfuerzo_predeterminado: null }],
  esfuerzos_predeterminado: [],
  origen_modelos: "manifiesto",
  modos: [],
  limites: [],
  limites_ms: null,
  donde: { tipo: "automatico" },
  ejecuta_en: null,
  admite_wsl: false,
  ...over,
});

const four = [provider("claude"), provider("codex"), provider("opencode"), provider("agy")];
const lane = (key: string, agente: string, modelo: string | null = null): LaneDraft => ({ key, agente, modelo });
const agents = (lanes: LaneDraft[]) => lanes.map((l) => l.agente);

describe("initialLanes", () => {
  it("con cuatro CLIs, la actual y la siguiente", () => {
    expect(agents(initialLanes(four, "claude"))).toEqual(["claude", "codex"]);
    expect(agents(initialLanes(four, "opencode"))).toEqual(["opencode", "agy"]);
    // La siguiente de la última es la primera.
    expect(agents(initialLanes(four, "agy"))).toEqual(["agy", "claude"]);
    const lanes = initialLanes(four, "codex");
    expect(lanes.every((l) => l.modelo === null)).toBe(true);
    expect(new Set(lanes.map((l) => l.key)).size).toBe(2);
  });

  it("la siguiente se salta las que no se pueden usar", () => {
    const providers = [
      provider("claude"),
      provider("codex", { estado: "sin_instalar" }),
      provider("opencode", { estado: "sin_sesion" }),
      provider("agy", { estado: "sin_comprobar" }),
    ];
    expect(agents(initialLanes(providers, "claude"))).toEqual(["claude", "agy"]);
  });

  it("con una sola, dos veces esa", () => {
    expect(agents(initialLanes([provider("codex")], "codex"))).toEqual(["codex", "codex"]);
    const providers = [provider("claude"), provider("codex", { estado: "sin_instalar" })];
    expect(agents(initialLanes(providers, "claude"))).toEqual(["claude", "claude"]);
  });

  it("con la actual sin instalar, empieza por la primera disponible", () => {
    const providers = [
      provider("claude", { estado: "sin_instalar" }),
      provider("codex"),
      provider("opencode"),
    ];
    expect(agents(initialLanes(providers, "claude"))).toEqual(["codex", "opencode"]);
  });
});

describe("launchProblem", () => {
  const ok = [lane("0", "claude"), lane("1", "codex")];

  it("un caso válido no tiene problema", () => {
    expect(launchProblem("compara esto", ok, four)).toBeNull();
    // La misma CLI con otro modelo es otra fila.
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "claude", "a")], four)).toBeNull();
  });

  it("sin encargo", () => {
    expect(launchProblem("  \n ", ok, four)).toBe("Escribe el encargo.");
  });

  it("menos de dos filas o más de cinco", () => {
    expect(launchProblem("x", [lane("0", "claude")], four)).toBe("Elige al menos 2 agentes.");
    const six = Array.from({ length: MAX_LANES + 1 }, (_, i) => lane(String(i), "claude", `m${i}`));
    expect(launchProblem("x", six, four)).toBe("Como mucho, 5 agentes.");
  });

  it("una CLI sin instalar o sin sesión", () => {
    const providers = [provider("claude"), provider("codex", { estado: "sin_instalar" }), provider("opencode", { estado: "sin_sesion" })];
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "codex")], providers)).toBe("CODEX no está instalado.");
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "opencode")], providers)).toBe("OPENCODE no tiene sesión.");
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "otra")], providers)).toBe("otra no está instalado.");
  });

  it("dos filas idénticas", () => {
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "claude")], four)).toBe(
      "Dos filas tienen el mismo agente y el mismo modelo.",
    );
    expect(launchProblem("x", [lane("0", "codex", "a"), lane("1", "claude"), lane("2", "codex", "a")], four)).toBe(
      "Dos filas tienen el mismo agente y el mismo modelo.",
    );
  });
});

describe("toRequest", () => {
  it("cada fila con su CLI y su modelo, y sin esfuerzo", () => {
    expect(toRequest([lane("0", "claude"), lane("1", "codex", "a")])).toEqual([
      { agente: "claude", modelo: null, esfuerzo: null },
      { agente: "codex", modelo: "a", esfuerzo: null },
    ]);
  });
});
