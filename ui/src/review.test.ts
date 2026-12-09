import { describe, expect, it } from "vitest";
import type { ConversacionId } from "./generated/ConversacionId";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Revision } from "./generated/Revision";
import { defaultReviewer, reviewLabel, reviewPreview } from "./review";

const dummyConvId = "c-123" as ConversacionId;

const mockProvider = (id: string, estado: ProviderInfo["estado"] = "disponible"): ProviderInfo => ({
  id,
  nombre: id.toUpperCase(),
  letra: id[0].toUpperCase(),
  color: "#000",
  estado,
  detalle: null,
  login: null,
  aviso: null,
  tarjetas: true,
  informa_limites: false,
  modelos: [],
  esfuerzos_predeterminado: [],
  origen_modelos: "cli",
  modos: [],
  agentes_sesion: [],
  limites: [],
  limites_ms: null,
  donde: { tipo: "automatico" },
  ejecuta_en: "Windows",
  admite_wsl: false,
  clave: null,
  version_cli: null,
  comandos: [],
  novedad: null,
  admite_steer: false,
});

describe("defaultReviewer", () => {
  it("con cuatro CLIs elige la primera disponible distinta a la actual", () => {
    const providers = [
      mockProvider("claude", "disponible"),
      mockProvider("codex", "disponible"),
      mockProvider("opencode", "disponible"),
      mockProvider("agy", "disponible"),
    ];
    expect(defaultReviewer(providers, "claude")).toBe("codex");
    expect(defaultReviewer(providers, "codex")).toBe("claude");
  });

  it("con solo la actual disponible elige la misma", () => {
    const providers = [
      mockProvider("claude", "disponible"),
      mockProvider("codex", "sin_sesion"),
      mockProvider("opencode", "sin_instalar"),
    ];
    expect(defaultReviewer(providers, "claude")).toBe("claude");
  });

  it("con ninguna disponible devuelve null", () => {
    const providers = [
      mockProvider("claude", "sin_sesion"),
      mockProvider("codex", "sin_instalar"),
    ];
    expect(defaultReviewer(providers, "claude")).toBeNull();
    expect(defaultReviewer([], "claude")).toBeNull();
  });
});

describe("reviewLabel", () => {
  it("devuelve el rótulo correspondiente en cada estado", () => {
    const revEnCurso: Revision = {
      conversacion: dummyConvId,
      estado: "en_curso",
      texto: null,
      enviada: false,
    };
    expect(reviewLabel(revEnCurso)).toBe("Revisión en curso…");

    const revLista: Revision = {
      conversacion: dummyConvId,
      estado: "lista",
      texto: "Todo bien",
      enviada: false,
    };
    expect(reviewLabel(revLista)).toBe("Revisión lista");

    const revFallida: Revision = {
      conversacion: dummyConvId,
      estado: "fallida",
      texto: null,
      enviada: false,
    };
    expect(reviewLabel(revFallida)).toBe("La revisión falló");
  });

  it("cuando enviada es true devuelve 'Revisión enviada al agente'", () => {
    const revEnviada: Revision = {
      conversacion: dummyConvId,
      estado: "lista",
      texto: "Todo bien",
      enviada: true,
    };
    expect(reviewLabel(revEnviada)).toBe("Revisión enviada al agente");
  });
});

describe("reviewPreview", () => {
  it("con texto nulo o vacío devuelve cadena vacía", () => {
    expect(reviewPreview(null)).toBe("");
    expect(reviewPreview("")).toBe("");
    expect(reviewPreview("   \n\n  \t  ")).toBe("");
  });

  it("con texto de una línea lo devuelve", () => {
    expect(reviewPreview("Todo correcto en este commit")).toBe("Todo correcto en este commit");
  });

  it("con varias líneas devuelve las dos primeras no vacías", () => {
    const multi = "\n\n  Primera línea del veredicto.  \n\n  Segunda línea con más datos.  \nTercera línea ignorada.";
    expect(reviewPreview(multi)).toBe("Primera línea del veredicto.\nSegunda línea con más datos.");
  });

  it("con texto largo recorta hasta 200 caracteres", () => {
    const largo = "a".repeat(300);
    const resultado = reviewPreview(largo);
    expect(resultado).toHaveLength(200);
    expect(resultado).toBe("a".repeat(200));
  });
});
