// Los textos de los permisos. Lo que decide de verdad está en el núcleo.
import type { AgenteSesionInfo } from "./generated/AgenteSesionInfo";
import type { Concesion } from "./generated/Concesion";
import type { Conversacion } from "./generated/Conversacion";
import type { ModoInfo } from "./generated/ModoInfo";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { ProviderInfo } from "./generated/ProviderInfo";

export const MODES: { value: ModoPermisos; label: string; description: string }[] = [
  {
    value: "solo_lectura",
    label: "Solo lectura",
    description: "Planifica y lee. No escribe ni ejecuta.",
  },
  {
    value: "preguntar",
    label: "Preguntar",
    description: "Pregunta antes de escribir o de ejecutar un comando que no sea trivial.",
  },
  {
    value: "aceptar_ediciones",
    label: "Aceptar ediciones",
    description: "Edita en sus carpetas sin preguntar. Pregunta fuera de ellas y antes de ejecutar comandos.",
  },
  {
    value: "automatico",
    label: "Automático",
    description: "Decide el clasificador de la CLI, sin tarjetas. Tus reglas de rechazo siguen valiendo.",
  },
  {
    value: "acceso_total",
    label: "Acceso total",
    description:
      "Sin preguntas y sin barreras de la CLI. Pide confirmación en cada conversación. Tus reglas de rechazo llegan a las CLIs que las admiten.",
  },
];

export function modeLabel(mode: ModoPermisos): string {
  return MODES.find((m) => m.value === mode)?.label ?? mode;
}

/** El preajuste de la conversación: el guardado por id y, si ya no existe, el primero de su categoría. */
export function activePreset(provider: ProviderInfo | undefined, conv: Conversacion): ModoInfo | undefined {
  const modes = provider?.modos ?? [];
  const saved = conv.preajuste_permisos;
  if (saved) {
    const byId = modes.find((entry) => entry.id === saved);
    if (byId) return byId;
  }
  return modes.find((entry) => entry.modo === conv.modo_permisos);
}

/** El agente primario de la conversación: el elegido o el primero que anuncia el proveedor. */
function sessionAgent(provider: ProviderInfo | undefined, conv: Conversacion): AgenteSesionInfo | undefined {
  const agents = provider?.agentes_sesion ?? [];
  return agents.find((entry) => entry.id === conv.agente_sesion) ?? agents[0];
}

/**
 * Lo que dice el botón del compositor: en un proveedor con agentes de sesión, el agente y su preajuste nativo
 * (`Build · Ask`); como su agente `Plan` es de solo lectura, ahí basta `Plan`. En el resto, el nombre nativo.
 */
export function composerModeButtonLabel(provider: ProviderInfo | undefined, conv: Conversacion): string {
  const label = activePreset(provider, conv)?.etiqueta || modeLabel(conv.modo_permisos);
  if ((provider?.agentes_sesion.length ?? 0) > 0) {
    const agent = sessionAgent(provider, conv);
    if (agent?.id === "plan" || conv.modo_permisos === "solo_lectura") {
      return provider?.agentes_sesion.find((entry) => entry.id === "plan")?.nombre ?? "Plan";
    }
    return agent ? `${agent.nombre} · ${label}` : label;
  }
  return label;
}

/** El orden de la rotación de Claude Desktop con Shift+Tab. */
const CLAUDE_ROTATION = ["manual", "accept_edits", "plan", "auto"];

/** Si Shift+Tab puede pararse en ese preajuste: nunca uno que pida confirmación ni el acceso total. */
function shiftTabSafe(entry: ModoInfo): boolean {
  return !entry.pide_confirmacion && entry.modo !== "acceso_total";
}

/** El siguiente preajuste de la rotación de Claude. Salta siempre los que piden confirmación, y los
 * preajustes de otras categorías no entran en la rotación: solo los cuatro de Claude Desktop. */
export function nextClaudeShiftTabPreset(modos: readonly ModoInfo[], currentId: string): ModoInfo | undefined {
  const ordered = CLAUDE_ROTATION.map((id) => modos.find((entry) => entry.id === id)).filter(
    (entry): entry is ModoInfo => entry !== undefined && shiftTabSafe(entry),
  );
  if (ordered.length === 0) return undefined;
  const at = ordered.findIndex((entry) => entry.id === currentId);
  return ordered[(at + 1) % ordered.length];
}

/** El orden de la rotación de agentes de OpenCode con Tab. */
const OPENCODE_AGENTS = ["build", "plan"];

/** El siguiente agente primario de OpenCode: `build`, `plan` y los personalizados que anuncie. */
export function nextOpenCodeTabAgent(
  agentes: readonly AgenteSesionInfo[],
  currentAgent: string | null,
): AgenteSesionInfo | undefined {
  const ordered: AgenteSesionInfo[] = [];
  for (const id of OPENCODE_AGENTS) {
    const entry = agentes.find((candidate) => candidate.id === id);
    if (entry) ordered.push(entry);
  }
  for (const entry of agentes) if (!ordered.includes(entry)) ordered.push(entry);
  if (ordered.length === 0) return undefined;
  const at = currentAgent === null ? -1 : ordered.findIndex((entry) => entry.id === currentAgent);
  return ordered[(at + 1) % ordered.length];
}

/** Si elegir ese agente pide confirmación: los personalizados, que el núcleo no conoce de antemano. */
export function agentNeedsConfirmation(id: string): boolean {
  return !OPENCODE_AGENTS.includes(id);
}

/**
 * El id que viaja al núcleo. Las filas del respaldo, mientras el proveedor no cargó, llevan el nombre de la
 * categoría en el `id`; eso no es un preajuste suyo y no se le pide.
 */
export function presetIdFor(provider: ProviderInfo | undefined, entry: ModoInfo): string | null {
  return provider?.modos.some((candidate) => candidate.id === entry.id) ? entry.id : null;
}

/**
 * El preajuste con el que se entra en un agente de sesión: `Plan` lleva al de solo lectura; al salir se vuelve
 * al último de escritura solo si no pide confirmación, y si no, a `Ask`. Un preajuste que pide confirmación
 * no se elige nunca desde un atajo.
 */
export function presetForAgent(
  modos: readonly ModoInfo[],
  agentId: string,
  lastWritable: ModoInfo | undefined,
): ModoInfo | undefined {
  if (agentId === "plan") return modos.find((entry) => entry.modo === "solo_lectura");
  // El recordado solo vale si este proveedor lo tiene: al cambiar de CLI sus preajustes no se reutilizan.
  const remembered = lastWritable
    ? modos.find((entry) => entry.id === lastWritable.id && entry.modo === lastWritable.modo)
    : undefined;
  if (remembered && remembered.modo !== "solo_lectura" && !remembered.pide_confirmacion) return remembered;
  return modos.find((entry) => entry.modo === "preguntar") ?? modos.find((entry) => entry.modo === "solo_lectura");
}

/**
 * La franja de D5: coordinar en solo lectura no deja delegar, y ofrece el cambio en un clic al preajuste
 * canónico de Preguntar. Cuando ese preajuste no es una barrera, repite el aviso permanente del proveedor.
 */
export function planCoordinationWarning(
  conv: Conversacion,
  provider: ProviderInfo | undefined,
): { message: string; targetPreset: ModoInfo; targetAgent: string | null; notice: string | null } | null {
  const coordinating = conv.forma_trabajo === "orquestar" || conv.forma_trabajo === "anthill";
  if (!coordinating || conv.modo_permisos !== "solo_lectura") return null;
  const targetPreset = (provider?.modos ?? []).find((entry) => entry.modo === "preguntar");
  if (!targetPreset) return null;
  const label = activePreset(provider, conv)?.etiqueta || modeLabel(conv.modo_permisos);
  return {
    message: `En modo ${label}, el coordinador no puede delegar tareas.`,
    targetPreset,
    targetAgent: (provider?.agentes_sesion.length ?? 0) > 0 ? "build" : null,
    notice: targetPreset.barrera ? null : (provider?.aviso ?? null),
  };
}

/** Lo que la interfaz confirma antes de aplicar un preajuste: una vez por conversación y sin guardarse. */
export type PendingPermission = {
  mode: ModoPermisos;
  preset: string | null;
  agent: string | null;
  label: string;
  description: string;
  /** Lo que dice el botón que concede el preajuste; el acceso total conserva su texto de siempre. */
  confirm: string;
};

/**
 * Lo que hay que confirmar antes de aplicar un preajuste, o `null` si no pide confirmación: los preajustes
 * que la piden y los agentes de sesión que no son `build` ni `plan`.
 */
export function confirmationFor(
  provider: ProviderInfo | undefined,
  mode: ModoPermisos,
  preset: string | null,
  agent: string | null,
): PendingPermission | null {
  const chosen = provider?.modos.find((entry) => (preset ? entry.id === preset : entry.modo === mode));
  const session = agent ? provider?.agentes_sesion.find((entry) => entry.id === agent) : undefined;
  // Sin proveedor cargado no hay preajuste que mirar: el acceso total se confirma igual, como siempre.
  const asks = chosen ? chosen.pide_confirmacion : mode === "acceso_total";
  const unknownAgent = agent !== null && agentNeedsConfirmation(agent);
  if (!asks && !unknownAgent) return null;
  const label = unknownAgent
    ? `${session?.nombre ?? agent} · ${chosen?.etiqueta ?? modeLabel(mode)}`
    : (chosen?.etiqueta ?? modeLabel(mode));
  return {
    mode,
    preset,
    agent,
    label,
    // Sin preajuste no hay descripción que enseñar, y el diálogo nunca puede quedarse sin decir qué concede.
    description: unknownAgent
      ? `El agente ${session?.nombre ?? agent} no es uno de los base de ${provider?.nombre ?? "la CLI"}: su comportamiento no está verificado.`
      : chosen?.descripcion || "Podrá escribir y ejecutar cualquier cosa sin preguntar.",
    confirm: mode === "acceso_total" ? "Dar acceso total" : unknownAgent ? `Usar ${session?.nombre ?? agent}` : `Activar ${label}`,
  };
}

export function grantSubject(grant: Concesion): string {
  switch (grant.sujeto.tipo) {
    case "herramienta":
    case "comando":
      return grant.sujeto.patron;
    case "ruta":
      return `${grant.sujeto.acceso === "lectura" ? "leer" : "escribir"} en ${grant.sujeto.ruta}`;
  }
}

export function grantScope(grant: Concesion): string {
  switch (grant.alcance) {
    case "siempre":
      return "Siempre";
    case "conversacion":
      return "Esta conversación";
    case "una_vez":
      return "Una vez";
  }
}
