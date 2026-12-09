// El selector de barra: el catálogo descubierto del proveedor activo y los comandos guardados en
// AgentForge, agrupados por origen (proveedor primero, AgentForge debajo; D1). Lógica pura, sin React:
// la pinta InlinePicker y la consume el compositor, que guarda de qué origen salió la fila elegida
// y la manda como command_source al enviar.
import type { AccionComando } from "./generated/AccionComando";
import type { AccionProveedor } from "./generated/AccionProveedor";
import type { ComandoProveedor } from "./generated/ComandoProveedor";
import type { OrigenComando } from "./generated/OrigenComando";
import type { TextoGuardado } from "./generated/TextoGuardado";
import type { PickerItem } from "./InlinePicker";

/** Una fila del selector de barra: lo de PickerItem más de dónde salió y cómo se despacha. */
export type SlashPickerRow = PickerItem & {
  /** El nombre sin la barra inicial («compact»): es lo que recibe applyTrigger al elegirla. */
  name: string;
  /** De dónde salió la fila: la orden fija de AgentForge, el proveedor o un comando guardado. */
  origin: "builtin" | OrigenComando;
  /** Cómo ejecuta el proveedor esa orden, si la fila es suya. */
  accion?: AccionComando;
  /** El SKILL.md de una skill de Codex elegida en barra (PP-06 la enviará como UserInput::Skill). */
  ruta_skill?: string | null;
};

/** La fila elegida en el selector, tal como viaja al núcleo al enviar. */
export type PickedSlashCommand = {
  /** El nombre sin la barra inicial. */
  name: string;
  /** De dónde salió: el proveedor o AgentForge. */
  source: OrigenComando;
  /** Cómo se despacha esa orden si es del proveedor; un comando guardado se envía como texto. */
  accion: AccionComando;
  /** El SKILL.md de una skill de Codex, si la fila lo traía. */
  ruta_skill: string | null;
};

/**
 * Los comandos del proveedor: los del proyecto sustituyen por nombre a los globales, salvo que el
 * global sea integrado de la CLI (un comando de repositorio nunca tapa a uno integrado). La entrada
 * "anthill" queda fuera siempre: es la fila fija del selector (D1). Orden alfabético por nombre.
 */
export function mergeProviderCommands(
  global: readonly ComandoProveedor[],
  project: readonly ComandoProveedor[],
): ComandoProveedor[] {
  const byName = new Map<string, ComandoProveedor>();
  for (const cmd of global) {
    if (cmd.nombre === "anthill" || byName.has(cmd.nombre)) continue;
    byName.set(cmd.nombre, cmd);
  }
  const seenProject = new Set<string>();
  for (const cmd of project) {
    if (cmd.nombre === "anthill" || seenProject.has(cmd.nombre)) continue;
    seenProject.add(cmd.nombre);
    const known = byName.get(cmd.nombre);
    if (!known || !known.integrado) byName.set(cmd.nombre, cmd);
  }
  return [...byName.values()].sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));
}

/** Primero los que empiezan por lo escrito; después, los que lo contienen en el nombre o la descripción. */
function filterSlash<T extends { nombre: string; descripcion: string }>(
  list: readonly T[],
  query: string,
): T[] {
  const needle = query.toLowerCase();
  if (needle === "") return [...list];
  const starts: T[] = [];
  const contains: T[] = [];
  for (const item of list) {
    const nombre = item.nombre.toLowerCase();
    if (nombre.startsWith(needle)) starts.push(item);
    else if (nombre.includes(needle) || item.descripcion.toLowerCase().includes(needle)) contains.push(item);
  }
  return [...starts, ...contains];
}

/**
 * Las filas del selector de barra para lo escrito tras la barra: primero la fija de anthill si
 * encaja, después el grupo del proveedor activo y por último el grupo AgentForge. Una colisión de
 * nombre se muestra dos veces, una por grupo (D1): el compositor manda el origen elegido.
 */
export function buildSlashPickerItems(params: {
  providerName: string;
  providerCommands: readonly ComandoProveedor[];
  savedCommands: readonly TextoGuardado[];
  query: string;
}): SlashPickerRow[] {
  const needle = params.query.toLowerCase();
  const rows: SlashPickerRow[] = [];
  if ("anthill".includes(needle)) {
    rows.push({
      id: "anthill",
      name: "anthill",
      label: "/anthill",
      detail: "Enjambre de agentes en paralelo con un tablero compartido. Gasta más cuota.",
      origin: "builtin",
    });
  }
  for (const cmd of filterSlash(params.providerCommands, params.query)) {
    rows.push({
      id: "prov:" + cmd.nombre,
      name: cmd.nombre,
      label: "/" + cmd.nombre,
      group: params.providerName,
      ...(cmd.pista_argumentos ? { hint: cmd.pista_argumentos } : {}),
      ...(cmd.descripcion ? { detail: cmd.descripcion } : {}),
      ...(cmd.accion === "abrir_tui" ? { badge: "Terminal" } : {}),
      origin: "proveedor",
      accion: cmd.accion,
      ruta_skill: cmd.ruta_skill,
    });
  }
  for (const cmd of filterSlash(params.savedCommands, params.query)) {
    rows.push({
      id: "af:" + cmd.id,
      name: cmd.nombre,
      label: "/" + cmd.nombre,
      group: "AgentForge",
      ...(cmd.descripcion ? { detail: cmd.descripcion } : {}),
      origin: "agent_forge",
    });
  }
  return rows;
}

/**
 * La errata de Codex: lo tecleado como /nombre que Codex no conoce, ni como comando suyo ni como
 * comando guardado, gastaría un turno entero en vano. Devuelve el token "/nombre" para avisar sin
 * bloquear; en cualquier otro proveedor devuelve null y el texto pasa tal cual (Q27).
 */
export function unknownCodexSlash(params: {
  providerId: string;
  text: string;
  providerCommands: readonly ComandoProveedor[];
  savedCommands: readonly TextoGuardado[];
}): string | null {
  if (params.providerId !== "codex") return null;
  const match = /^\/([a-z0-9_-]+)/.exec(params.text.trimStart());
  const nombre = match?.[1];
  if (!nombre || nombre === "anthill") return null;
  if (params.providerCommands.some((cmd) => cmd.nombre === nombre)) return null;
  if (params.savedCommands.some((cmd) => cmd.nombre === nombre)) return null;
  return "/" + nombre;
}

/** Lo que el compositor hace con un `/nombre` al enviarlo o al ejecutarlo desde el selector, sin gastar un turno. */
export type LocalSlashResolution =
  | { type: "text" }
  | { type: "open_model_picker" }
  | { type: "open_permission_picker" }
  | { type: "open_effort_picker" }
  | { type: "set_model"; model: string }
  | { type: "set_effort"; effort: string | null }
  | { type: "set_plan" }
  | { type: "new_conversation" }
  | { type: "rename"; title: string }
  | { type: "focus_title" }
  | { type: "fork" }
  | { type: "rpc"; action: AccionProveedor }
  | { type: "notice"; message: string };

/**
 * Las órdenes que son control local por su nombre aunque el catálogo aún no haya llegado (sin sondeo,
 * el selector solo enseña `/anthill` y lo tecleado a mano debe funcionar igual): son las que la ficha
 * mapea, y solo ellas. Las de RPC no entran: sin `accion === "rpc_proveedor"` en el catálogo, un
 * `/compact` tecleado sigue el camino de siempre.
 */
const LOCAL_CONTROL_NAMES = new Set([
  "model",
  "models",
  "permissions",
  "effort",
  "clear",
  "new",
  "rename",
  "fork",
  "plan",
]);

/**
 * Despacha un `/nombre` escrito en el compositor: lo clasificado como control local abre el control
 * de AgentForge que le toca, y lo de RPC se convierte en la acción estructurada del proveedor. Lo demás
 * (texto normal, lo de solo terminal, una fila de AgentForge elegida a propósito) devuelve `text` y el
 * envío sigue como hasta ahora. Puro: el compositor pone los modelos y niveles que valen para validar
 * los argumentos.
 */
export function resolveComposerSlashAction(
  input: string,
  providerId: string,
  commands: readonly ComandoProveedor[],
  extras: {
    /** La fila de barra elegida, si el texto viene de ella: su origen manda (D1). */
    picked?: PickedSlashCommand | null;
    /** Los ids de modelo que el proveedor ofrece ahora. */
    models?: readonly string[];
    /** Los niveles de esfuerzo del modelo actual. */
    effortLevels?: readonly string[];
  } = {},
): LocalSlashResolution {
  const match = /^\/([A-Za-z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(input.trim());
  if (!match) return { type: "text" };
  const name = match[1];
  const arg = (match[2] ?? "").trim();

  const picked = extras.picked && extras.picked.name === name ? extras.picked : null;
  // La fila de AgentForge elegida a propósito nunca se intercepta: el núcleo expande el comando guardado (D1).
  if (picked?.source === "agent_forge") return { type: "text" };

  const accion = picked?.accion ?? commands.find((cmd) => cmd.nombre === name)?.accion;

  if (accion === "rpc_proveedor") {
    switch (name) {
      case "compact":
        return { type: "rpc", action: { kind: "compact", instructions: arg || null } };
      case "review":
        return { type: "rpc", action: { kind: "review", target: arg || null } };
      case "undo":
        return { type: "rpc", action: { kind: "undo_turn" } };
      default:
        return { type: "text" };
    }
  }

  const local = accion === "control_local" || (accion === undefined && LOCAL_CONTROL_NAMES.has(name));
  if (!local) return { type: "text" };

  switch (name) {
    case "model":
    case "models": {
      if (!arg) return { type: "open_model_picker" };
      return (extras.models ?? []).includes(arg)
        ? { type: "set_model", model: arg }
        : { type: "notice", message: `No hay un modelo «${arg}» disponible.` };
    }
    case "permissions":
      return { type: "open_permission_picker" };
    case "plan":
      // El preajuste `plan` solo lo tienen Codex y OpenCode: en el resto, `/plan` es texto como siempre.
      return providerId === "codex" || providerId === "opencode" ? { type: "set_plan" } : { type: "text" };
    case "effort": {
      if (!arg) return { type: "open_effort_picker" };
      if (arg === "auto") return { type: "set_effort", effort: null };
      return (extras.effortLevels ?? []).includes(arg)
        ? { type: "set_effort", effort: arg }
        : { type: "notice", message: `«${arg}» no es un nivel de esfuerzo del modelo actual.` };
    }
    case "clear":
    case "new":
      return { type: "new_conversation" };
    case "rename":
      return arg ? { type: "rename", title: arg } : { type: "focus_title" };
    case "fork":
      return { type: "fork" };
    default:
      return { type: "text" };
  }
}

/**
 * Si Enter sobre esa fila del selector la ejecuta en vez de dejarla escrita en el campo: solo las de
 * control local del proveedor. Con Tab (o con el ratón) la fila se completa como siempre, para poder
 * escribir los argumentos; las de RPC se completan y se ejecutan al enviar.
 */
export function slashRowExecutesOnEnter(row: SlashPickerRow): boolean {
  return row.origin === "proveedor" && row.accion === "control_local";
}
