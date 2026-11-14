// El lanzador de multi-runs, sin React: el mismo encargo a varios agentes.
import { type Attention, attentionOf } from "./attention";
import type { Carril } from "./generated/Carril";
import type { CarrilPedido } from "./generated/CarrilPedido";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { Mensaje } from "./generated/Mensaje";
import type { PendingApproval } from "./generated/PendingApproval";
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

/** El grupo de una conversación, si pertenece a uno. */
export function groupOf(groups: readonly GrupoParalelo[], conversation: string): GrupoParalelo | undefined {
  return groups.find((group) => group.carriles.some((lane) => lane.conversacion === conversation));
}

/** Los ids de todas las conversaciones que son carril de algún grupo. */
export function laneIds(groups: readonly GrupoParalelo[]): Set<string> {
  return new Set(groups.flatMap((group) => group.carriles.map((lane) => lane.conversacion)));
}

/** Lo que enseña la tarjeta de un carril. */
export type LaneSummary = {
  conversation: string;
  agent: string;
  model: string | null;
  attention: Attention;
  /** El texto de su última respuesta, en una línea, hasta 280 caracteres. "" si aún no hay. */
  lastText: string;
  /** Archivos cambiados según su último resultado de turno; `null` si no hay resultado. */
  filesChanged: number | null;
  error: string | null;
};

/** Lo más largo que enseña una tarjeta de lo último que dijo su agente. */
const LAST_TEXT_MAX = 280;

/** El texto de la última respuesta del agente que dijo algo, en una línea y cortado. */
function lastAgentText(messages: readonly Mensaje[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.autor.tipo !== "agente") continue;
    const text = message.partes
      .flatMap((part) => (part.tipo === "text" ? [part.texto] : []))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text === "") continue;
    return text.length > LAST_TEXT_MAX ? `${text.slice(0, LAST_TEXT_MAX - 1).trimEnd()}…` : text;
  }
  return "";
}

/** Cuántos archivos cambió el último turno con resultado, o `null` si ninguno lo tiene. */
function lastFilesChanged(messages: readonly Mensaje[]): number | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const parts = messages[index].partes;
    for (let at = parts.length - 1; at >= 0; at--) {
      const part = parts[at];
      if (part.tipo === "turn_result") {
        return part.raices.reduce((total, root) => total + root.archivos.length, 0);
      }
    }
  }
  return null;
}

/** La tarjeta de un carril: su estado con sus aprobaciones, lo último que dijo y lo que cambió. */
export function laneSummary(
  lane: Carril,
  info: ConversationInfo | undefined,
  messages: readonly Mensaje[] | undefined,
  approvals: readonly PendingApproval[],
): LaneSummary {
  // Un carril que no llegó a empezar falló, aunque su conversación esté en reposo.
  const attention: Attention = lane.error ? "failed" : info ? attentionOf(info, [...approvals]) : "unknown";
  const failure = info?.turn.state === "failed" ? info.turn.message : null;
  return {
    conversation: lane.conversacion,
    agent: lane.agente,
    model: lane.modelo,
    attention,
    lastText: messages ? lastAgentText(messages) : "",
    filesChanged: messages ? lastFilesChanged(messages) : null,
    error: lane.error ?? failure,
  };
}

/** Todos los carriles han dejado de trabajar. */
export function groupSettled(summaries: readonly LaneSummary[]): boolean {
  // Uno que espera tu permiso no ha terminado: su turno sigue abierto.
  return summaries.every((summary) => summary.attention !== "working" && summary.attention !== "blocked");
}
