// El lanzador de multi-runs, sin React: el mismo encargo a varios agentes.
import type { CarrilPedido } from "./generated/CarrilPedido";
import type { ProviderInfo } from "./generated/ProviderInfo";

export const MIN_LANES = 2;
export const MAX_LANES = 5;
/** Una fila del lanzador. */
export type LaneDraft = { key: string; agente: string; modelo: string | null };

/** Lo que se puede lanzar: instalado y con sesión. */
function usable(provider: ProviderInfo): boolean {
  return provider.estado !== "sin_instalar" && provider.estado !== "sin_sesion";
}

/** Las dos filas con las que se abre: la CLI actual y la siguiente disponible; si solo hay una, dos veces esa. */
export function initialLanes(providers: readonly ProviderInfo[], current: string): LaneDraft[] {
  const available = providers.filter(usable);
  if (available.length === 0) {
    // Sin nada que lanzar, se abre con la actual: el motivo se ve junto a «Lanzar».
    return [
      { key: "0", agente: current, modelo: null },
      { key: "1", agente: current, modelo: null },
    ];
  }
  // Si la actual no se puede usar, se empieza por la primera que sí.
  const start = Math.max(
    0,
    available.findIndex((provider) => provider.id === current),
  );
  const first = available[start];
  const second = available[(start + 1) % available.length];
  return [
    { key: "0", agente: first.id, modelo: null },
    { key: "1", agente: second.id, modelo: null },
  ];
}

/** Por qué no se puede lanzar, o `null`. Texto vacío, menos de 2 o más de 5 filas, una CLI sin instalar o sin sesión, o dos filas idénticas. */
export function launchProblem(
  text: string,
  lanes: readonly LaneDraft[],
  providers: readonly ProviderInfo[],
): string | null {
  if (text.trim() === "") return "Escribe el encargo.";
  if (lanes.length < MIN_LANES) return `Elige al menos ${MIN_LANES} agentes.`;
  if (lanes.length > MAX_LANES) return `Como mucho, ${MAX_LANES} agentes.`;
  for (const lane of lanes) {
    const provider = providers.find((known) => known.id === lane.agente);
    if (!provider || provider.estado === "sin_instalar") {
      return `${provider?.nombre ?? lane.agente} no está instalado.`;
    }
    if (provider.estado === "sin_sesion") return `${provider.nombre} no tiene sesión.`;
  }
  const seen = new Set<string>();
  for (const lane of lanes) {
    const id = JSON.stringify([lane.agente, lane.modelo]);
    if (seen.has(id)) return "Dos filas tienen el mismo agente y el mismo modelo.";
    seen.add(id);
  }
  return null;
}

/** Las filas como las espera el núcleo. */
export function toRequest(lanes: readonly LaneDraft[]): CarrilPedido[] {
  // El esfuerzo no se elige por carril: decide cada CLI.
  return lanes.map((lane) => ({ agente: lane.agente, modelo: lane.modelo, esfuerzo: null }));
}
