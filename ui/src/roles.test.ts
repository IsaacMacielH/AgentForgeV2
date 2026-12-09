import { describe, expect, it } from "vitest";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";
import {
  blankRole,
  EMPTY_TEAM,
  modelChoices,
  modelsSummary,
  setRoleModels,
  teamRows,
  toggleModel,
  toggleRole,
  workingCount,
} from "./roles";

const provider = (id: string, estado: ProviderInfo["estado"] = "disponible"): ProviderInfo => ({
  id,
  nombre: id === "claude" ? "Claude" : "Codex",
  letra: id[0].toUpperCase(),
  color: "#000",
  estado,
  detalle: null,
  login: null,
  aviso: null,
  tarjetas: true,
  informa_limites: false,
  modelos: [
    { id: "opus", nombre: "Opus", esfuerzos: [], esfuerzo_predeterminado: null },
    { id: "sonnet", nombre: "Sonnet", esfuerzos: [], esfuerzo_predeterminado: null },
    { id: "haiku", nombre: "Haiku", esfuerzos: [], esfuerzo_predeterminado: null },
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
});

const rol = (id: string, agente = "claude", modelos: string[] = []): Rol => ({
  ...blankRole(agente),
  id,
  nombre: id,
  modelos,
});

describe("el equipo de un orquestador", () => {
  const roles = [rol("front", "claude", ["sonnet"]), rol("qa", "codex")];
  const providers = [provider("claude"), provider("codex")];

  it("sin cambios, todos trabajan con sus modelos por defecto", () => {
    const rows = teamRows(roles, EMPTY_TEAM, providers);
    expect(rows.map((row) => [row.rol.id, row.active, row.models])).toEqual([
      ["front", true, ["sonnet"]],
      ["qa", true, []],
    ]);
    expect(workingCount(rows)).toBe(2);
  });

  it("apaga un rol, pero nunca el último que trabaja", () => {
    const rows = teamRows(roles, EMPTY_TEAM, providers);
    const team = toggleRole(EMPTY_TEAM, rows, "qa");
    expect(team.apagados).toEqual(["qa"]);
    const left = teamRows(roles, team, providers);
    expect(toggleRole(team, left, "front")).toBe(team);
    expect(toggleRole(team, left, "qa").apagados).toEqual([]);
    expect(workingCount(left)).toBe(1);
  });

  it("un rol cuya CLI falta no cuenta como alguien que trabaja", () => {
    const rows = teamRows(roles, EMPTY_TEAM, [provider("claude"), provider("codex", "sin_instalar")]);
    expect(rows[1].missing).toBe(true);
    expect(toggleRole(EMPTY_TEAM, rows, "front")).toBe(EMPTY_TEAM);
  });

  it("los modelos del equipo sustituyen a los del rol, y volver a los suyos no guarda nada", () => {
    const team = setRoleModels(EMPTY_TEAM, roles[0], ["haiku"]);
    expect(teamRows(roles, team, providers)[0].models).toEqual(["haiku"]);
    expect(setRoleModels(team, roles[0], ["sonnet"]).modelos).toEqual([]);
    // Cualquiera, en un rol que tenía modelos, sí se guarda.
    expect(setRoleModels(EMPTY_TEAM, roles[0], []).modelos).toEqual([{ rol: "front", modelos: [] }]);
  });
});

describe("elegir modelos", () => {
  it("desde cualquiera, marcar uno limita a ese; el último no se desmarca", () => {
    expect(toggleModel([], "haiku")).toEqual(["haiku"]);
    expect(toggleModel(["haiku"], "sonnet")).toEqual(["haiku", "sonnet"]);
    expect(toggleModel(["haiku", "sonnet"], "haiku")).toEqual(["sonnet"]);
    expect(toggleModel(["sonnet"], "sonnet")).toEqual(["sonnet"]);
  });

  it("se resumen con sus nombres y no se pierde uno que la CLI ya no lista", () => {
    const claude = provider("claude");
    expect(modelsSummary(claude, [])).toBe("Cualquier modelo");
    expect(modelsSummary(claude, ["sonnet", "haiku"])).toBe("Sonnet · Haiku");
    expect(modelChoices(claude, ["viejo"]).map((model) => model.id)).toEqual(["opus", "sonnet", "haiku", "viejo"]);
  });
});
