import { describe, expect, it } from "vitest";
import { keyStatus } from "./ApiKeySetting";
import type { ProviderInfo } from "./generated/ProviderInfo";

const provider = (clave: ProviderInfo["clave"]): ProviderInfo => ({
  id: "openference",
  nombre: "Openference",
  letra: "F",
  color: "#000",
  estado: "sin_sesion",
  detalle: null,
  login: null,
  aviso: null,
  tarjetas: true,
  informa_limites: false,
  modelos: [],
  esfuerzos_predeterminado: [],
  origen_modelos: "manifiesto",
  modos: [],
  agentes_sesion: [],
  limites: [],
  limites_ms: null,
  donde: { tipo: "automatico" },
  ejecuta_en: null,
  admite_wsl: false,
  clave,
  version_cli: null,
  comandos: [],
  novedad: null,
  admite_steer: false,
});

describe("la clave de API", () => {
  it("dice si hay una guardada sin mostrarla", () => {
    expect(keyStatus(provider({ ayuda: "Tu clave.", guardada: true }))).toContain("guardada, cifrada");
    expect(keyStatus(provider({ ayuda: "Tu clave.", guardada: false }))).toBe("No hay ninguna clave guardada.");
  });

  it("una CLI no tiene clave", () => {
    expect(keyStatus(provider(null))).toBeNull();
  });
});
