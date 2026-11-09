// Roles de worker y equipo de un orquestador (H10-19), para mostrarlos y cambiarlos. Quién trabaja lo
// decide el núcleo; esto solo calcula lo que se ve y el equipo que se envía.
import type { Equipo } from "./generated/Equipo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";

/** Un rol tal como se ve en el equipo de una conversación. */
export type TeamRow = {
  rol: Rol;
  provider: ProviderInfo | undefined;
  active: boolean;
  /** Sus modelos aquí. Vacío: cualquiera. */
  models: string[];
  /** Su CLI falta: no trabajará aunque esté encendido. */
  missing: boolean;
};

export const EMPTY_TEAM: Equipo = { apagados: [], modelos: [] };

/** Los modelos de un rol en un equipo: los que diga el equipo o, si no dice nada, los suyos. */
export function modelsOf(team: Equipo, rol: Rol): string[] {
  return team.modelos.find((entry) => entry.rol === rol.id)?.modelos ?? rol.modelos;
}

export function teamRows(roles: Rol[], team: Equipo, providers: ProviderInfo[]): TeamRow[] {
  return roles.map((rol) => {
    const provider = providers.find((candidate) => candidate.id === rol.agente);
    return {
      rol,
      provider,
      active: !team.apagados.includes(rol.id),
      models: modelsOf(team, rol),
      missing: !provider || provider.estado === "sin_instalar",
    };
  });
}

/** Cuántos roles trabajan de verdad: encendidos y con su CLI. */
export function workingCount(rows: TeamRow[]): number {
  return rows.filter((row) => row.active && !row.missing).length;
}

/** Enciende o apaga un rol. Apagar el último que trabaja no se admite: el orquestador se quedaría sin nadie. */
export function toggleRole(team: Equipo, rows: TeamRow[], rol: string): Equipo {
  if (team.apagados.includes(rol)) {
    return { ...team, apagados: team.apagados.filter((id) => id !== rol) };
  }
  const others = rows.filter((row) => row.rol.id !== rol && row.active && !row.missing);
  if (others.length === 0) return team;
  return { ...team, apagados: [...team.apagados, rol] };
}

/** Fija los modelos de un rol en el equipo. Si son los suyos, no se guarda nada aparte. */
export function setRoleModels(team: Equipo, rol: Rol, models: string[]): Equipo {
  const rest = team.modelos.filter((entry) => entry.rol !== rol.id);
  const same = models.length === rol.modelos.length && models.every((model) => rol.modelos.includes(model));
  return { ...team, modelos: same ? rest : [...rest, { rol: rol.id, modelos: models }] };
}

/**
 * Marca o desmarca un modelo. Desde «cualquiera», marcar uno limita a ese. El último no se desmarca: volver
 * a «cualquiera» es una decisión aparte, porque puede usar los caros.
 */
export function toggleModel(models: string[], model: string): string[] {
  if (models.includes(model)) {
    return models.length === 1 ? models : models.filter((candidate) => candidate !== model);
  }
  return [...models, model];
}

/** El nombre de un modelo, si la CLI lo da. */
export function modelLabel(provider: ProviderInfo | undefined, model: string): string {
  return provider?.modelos.find((candidate) => candidate.id === model)?.nombre ?? model;
}

/** «Cualquier modelo» o los permitidos, separados por puntos. */
export function modelsSummary(provider: ProviderInfo | undefined, models: string[]): string {
  if (models.length === 0) return "Cualquier modelo";
  return models.map((model) => modelLabel(provider, model)).join(" · ");
}

/** Los modelos que se pueden elegir: los de la CLI y, por si ya no los lista, los que estaban elegidos. */
export function modelChoices(provider: ProviderInfo | undefined, chosen: string[]): { id: string; nombre: string }[] {
  const listed = provider?.modelos ?? [];
  const gone = chosen.filter((model) => !listed.some((candidate) => candidate.id === model));
  return [...listed, ...gone.map((id) => ({ id, nombre: id }))];
}

/** Un rol en blanco, para crearlo. El núcleo le pone el id. */
export function blankRole(agent: string): Rol {
  return { id: "", nombre: "", descripcion: "", instrucciones: "", agente: agent, modelos: [], permisos: null };
}

/** El texto del botón de la forma de trabajo. */
export function workModeLabel(orchestrating: boolean, rows: TeamRow[]): string {
  if (!orchestrating) return "Directo";
  const count = workingCount(rows);
  return `Orquestar · ${count} ${count === 1 ? "rol" : "roles"}`;
}
