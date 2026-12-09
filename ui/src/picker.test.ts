import { describe, expect, it } from "vitest";
import type { ProviderInfo } from "./generated/ProviderInfo";
import {
  autoEffortHint,
  effortLabel,
  effortLevels,
  isFallback,
  keptEffort,
  limitsLine,
  modelName,
  pickerRows,
  placeOf,
  placeOptions,
  placeValue,
  providerNotice,
  stateLabel,
} from "./picker";

const provider = (over: Partial<ProviderInfo>): ProviderInfo => ({
  id: "codex",
  nombre: "Codex",
  letra: "X",
  color: "#000",
  estado: "disponible",
  detalle: null,
  login: "codex login",
  aviso: null,
  tarjetas: true,
  informa_limites: true,
  modelos: [
    { id: "a", nombre: "Modelo A", esfuerzos: [], esfuerzo_predeterminado: null },
    { id: "b", nombre: "Modelo B", esfuerzos: [], esfuerzo_predeterminado: null },
  ],
  esfuerzos_predeterminado: [],
  origen_modelos: "cli",
  modos: [],
  agentes_sesion: [],
  limites: [],
  limites_ms: null,
  donde: { tipo: "automatico" },
  ejecuta_en: null,
  admite_wsl: true,
  clave: null,
  version_cli: null,
  comandos: [],
  novedad: null,
  admite_steer: false,
  ...over,
});

const preset = { id: "p", nombre: "Rápido", proveedor: "codex", modelo: "b" };

function labels(rows: ReturnType<typeof pickerRows>) {
  return rows.map((row) => {
    switch (row.kind) {
      case "section":
        return `# ${row.label}`;
      case "preset":
        return `preset ${row.preset.nombre}`;
      case "provider":
        return row.provider.nombre;
      case "model":
        return `${row.favorite ? "* " : ""}${row.model?.nombre ?? "Predeterminado"}`;
    }
  });
}

describe("las filas del selector", () => {
  it("van presets, proveedores y modelos, con el predeterminado primero", () => {
    expect(labels(pickerRows([provider({})], [preset], [], ""))).toEqual([
      "# Presets",
      "preset Rápido",
      "# Proveedores",
      "Codex",
      "Predeterminado",
      "Modelo A",
      "Modelo B",
    ]);
  });

  it("los favoritos suben, sin pasar al predeterminado", () => {
    const rows = labels(pickerRows([provider({})], [], ["codex/b"], ""));
    expect(rows).toEqual(["# Proveedores", "Codex", "Predeterminado", "* Modelo B", "Modelo A"]);
  });

  it("la búsqueda encuentra por modelo y por proveedor, con todas las palabras", () => {
    const providers = [provider({}), provider({ id: "o", nombre: "OpenCode", modelos: [] })];
    expect(labels(pickerRows(providers, [preset], [], "modelo b"))).toEqual([
      "# Presets",
      "preset Rápido",
      "# Proveedores",
      "Codex",
      "Modelo B",
    ]);
    expect(labels(pickerRows(providers, [], [], "opencode"))).toEqual([
      "# Proveedores",
      "OpenCode",
      "Predeterminado",
    ]);
    expect(pickerRows(providers, [preset], [], "nada de esto")).toEqual([]);
  });

  it("lo que no está instalado se ve, pero sin modelos", () => {
    const rows = pickerRows([provider({ estado: "sin_instalar" })], [], [], "");
    expect(labels(rows)).toEqual(["# Proveedores", "Codex"]);
  });

  it("un preset de un proveedor que ya no existe no sale", () => {
    expect(pickerRows([], [preset], [], "")).toEqual([]);
  });
});

describe("el esfuerzo", () => {
  const codex = provider({
    modelos: [
      { id: "a", nombre: "Modelo A", esfuerzos: ["low", "high", "xhigh"], esfuerzo_predeterminado: "high" },
      { id: "b", nombre: "Modelo B", esfuerzos: [], esfuerzo_predeterminado: null },
    ],
    esfuerzos_predeterminado: ["low", "high", "xhigh"],
  });

  it("cada modelo tiene los suyos, y sin modelo los del predeterminado", () => {
    expect(effortLevels(codex, "a")).toEqual(["low", "high", "xhigh"]);
    expect(effortLevels(codex, "b")).toEqual([]);
    expect(effortLevels(codex, "otro")).toEqual([]);
    expect(effortLevels(codex, null)).toEqual(["low", "high", "xhigh"]);
    expect(effortLevels(undefined, "a")).toEqual([]);
  });

  it("se dicen en español, y uno desconocido como lo dice la CLI", () => {
    expect(["low", "medium", "high", "xhigh", "max"].map(effortLabel)).toEqual([
      "Bajo",
      "Medio",
      "Alto",
      "Muy alto",
      "Máximo",
    ]);
    expect(effortLabel("turbo")).toBe("turbo");
  });

  it("al cambiar de modelo, el nivel sigue solo si el nuevo lo tiene", () => {
    expect(keptEffort(codex, "a", "xhigh")).toBe("xhigh");
    expect(keptEffort(codex, "b", "xhigh")).toBeNull();
    expect(keptEffort(codex, null, "low")).toBe("low");
    expect(keptEffort(codex, "a", null)).toBeNull();
  });

  it("Auto dice el nivel de la CLI cuando lo sabe", () => {
    expect(autoEffortHint(codex, "a")).toBe("Auto usa el nivel de Codex: Alto.");
    expect(autoEffortHint(codex, null)).toBe("Auto usa el nivel de Codex.");
  });
});

describe("el estado", () => {
  it("lo que no pregunta nunca sale como disponible", () => {
    expect(stateLabel(provider({ tarjetas: false }))).toBe("Sin preguntas");
    expect(stateLabel(provider({ tarjetas: false, estado: "sin_comprobar" }))).toBe("Sin preguntas");
    expect(stateLabel(provider({ estado: "sin_sesion" }))).toBe("Sin sesión");
  });

  it("sin sesión dice qué ejecutar", () => {
    expect(providerNotice(provider({ estado: "sin_sesion" }))).toContain("codex login");
    expect(providerNotice(provider({}))).toBeNull();
    expect(providerNotice(provider({ estado: "sin_instalar", detalle: "No se encontró." }))).toBe(
      "No se encontró.",
    );
  });

  it("sin comando de sesión, dice lo que falta", () => {
    const falta = "Falta la variable de entorno OPENFERENCE_API_KEY.";
    expect(providerNotice(provider({ estado: "sin_sesion", login: null, detalle: falta }))).toBe(falta);
    expect(providerNotice(provider({ estado: "sin_sesion", login: null }))).toBeNull();
  });

  it("un modelo que ya no está se muestra con su identificador", () => {
    expect(modelName(provider({}), "a")).toBe("Modelo A");
    expect(modelName(provider({}), "otro")).toBe("otro");
    expect(modelName(provider({}), null)).toBe("Predeterminado");
  });
});

describe("los límites", () => {
  const now = new Date(2026, 10, 1, 10, 0);

  it("quien no informa no muestra un cero", () => {
    expect(limitsLine(provider({ informa_limites: false, nombre: "Agy" }), now)).toBe(
      "Agy no informa de sus límites de uso.",
    );
    expect(limitsLine(provider({}), now)).toBe("Codex: aún no hay datos de uso.");
  });

  it("dice lo usado, lo alcanzado y cuándo reinicia", () => {
    const line = limitsLine(
      provider({
        limites: [
          {
            etiqueta: "5 horas",
            usado_pct: 40,
            reinicia_ms: new Date(2026, 10, 1, 12, 30).getTime(),
            alcanzado: false,
            ventana_ms: null,
          },
          { etiqueta: "7 días", usado_pct: null, reinicia_ms: null, alcanzado: true, ventana_ms: null },
        ],
      }),
      now,
    );
    expect(line).toContain("5 horas: 40 %, reinicia");
    expect(line).toContain("12:30");
    expect(line).toContain("7 días: alcanzado");
  });

  it("no repite lo alcanzado de una ventana que ya se reinició", () => {
    const expired = provider({
      limites: [
        {
          etiqueta: "5 horas",
          usado_pct: 100,
          reinicia_ms: new Date(2026, 10, 1, 9, 0).getTime(),
          alcanzado: true,
          ventana_ms: null,
        },
      ],
    });
    expect(limitsLine(expired, now)).toBe("Codex: aún no hay datos de uso.");

    const mixed = provider({
      limites: [
        {
          etiqueta: "5 horas",
          usado_pct: 100,
          reinicia_ms: new Date(2026, 10, 1, 9, 0).getTime(),
          alcanzado: true,
          ventana_ms: null,
        },
        { etiqueta: "7 días", usado_pct: 17, reinicia_ms: null, alcanzado: false, ventana_ms: null },
      ],
    });
    const line = limitsLine(mixed, now);
    expect(line).not.toContain("5 horas");
    expect(line).toContain("7 días: 17 %");
  });
});

describe("dónde se ejecuta una CLI", () => {
  it("ofrece Automático, Windows y una opción por distro si la CLI puede ir a WSL", () => {
    const values = placeOptions(provider({}), ["Ubuntu", "Debian"]).map((option) => option.label);
    expect(values).toEqual(["Automático", "Windows (PowerShell)", "WSL · Ubuntu", "WSL · Debian"]);
    const agy = placeOptions(provider({ admite_wsl: false }), ["Ubuntu"]);
    expect(agy.map((option) => option.value)).toEqual(["automatico", "windows"]);
  });

  it("la distro elegida sale aunque ya no esté, y el valor va y vuelve", () => {
    const elegida = provider({ donde: { tipo: "wsl", distro: "Vieja" } });
    expect(placeOptions(elegida, []).at(-1)).toEqual({ value: "wsl:Vieja", label: "WSL · Vieja" });
    for (const donde of [
      { tipo: "automatico" as const },
      { tipo: "windows" as const },
      { tipo: "wsl" as const, distro: "Ubuntu-22.04" },
    ]) {
      expect(placeOf(placeValue(donde))).toEqual(donde);
    }
  });
});

describe("isFallback", () => {
  it("da false sin reserva", () => {
    expect(isFallback(null, "claude", "sonnet")).toBe(false);
    expect(isFallback(null, "claude", null)).toBe(false);
  });

  it("coincide con la misma CLI y el mismo modelo", () => {
    expect(isFallback({ agente: "claude", modelo: "sonnet" }, "claude", "sonnet")).toBe(true);
  });

  it("no coincide con la misma CLI y otro modelo, ni con otra CLI", () => {
    expect(isFallback({ agente: "claude", modelo: "sonnet" }, "claude", "haiku")).toBe(false);
    expect(isFallback({ agente: "claude", modelo: "sonnet" }, "codex", "sonnet")).toBe(false);
  });

  it("la reserva sin modelo coincide con el predeterminado de la CLI y no con otro modelo", () => {
    expect(isFallback({ agente: "claude", modelo: null }, "claude", null)).toBe(true);
    expect(isFallback({ agente: "claude", modelo: null }, "claude", "sonnet")).toBe(false);
    expect(isFallback({ agente: "claude", modelo: "sonnet" }, "claude", null)).toBe(false);
  });
});
