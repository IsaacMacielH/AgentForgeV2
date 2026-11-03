// Qué hacer ante cada error (H10-05). Los fallos de un turno ya llegan explicados del núcleo; aquí van los
// de las órdenes, por su código. `Record` obliga a cubrirlos todos: un código nuevo no compila sin el suyo.
import type { CommandResult } from "./generated/CommandResult";
import type { ErrorCode } from "./generated/ErrorCode";
import type { Mensaje } from "./generated/Mensaje";
import type { ProviderErrorKind } from "./generated/ProviderErrorKind";
import type { TurnState } from "./generated/TurnState";

export const COMMAND_ADVICE: Record<ErrorCode, string> = {
  unauthorized: "Cierra AgentForge del todo y vuelve a abrirlo: la ventana y el núcleo no se reconocen.",
  version_mismatch: "Reinicia el núcleo desde el aviso de arriba para usar el de esta versión.",
  bad_request: "Es un fallo de AgentForge. Vuelve a intentarlo y, si se repite, guarda el archivo core.log de la carpeta de datos.",
  not_found: "Ya no existe: puede que se cerrara o se borrara mientras tanto. Elige otra en la barra lateral.",
  not_running: "Ya había terminado: no hace falta hacer nada.",
  spawn_failed: "Comprueba que el programa está instalado y que puedes ejecutarlo desde una terminal.",
  turn_in_progress: "Espera a que termine el turno en curso, o detenlo, y vuelve a intentarlo.",
  invalid_folder: "Elige una carpeta que exista y en la que puedas escribir.",
  provider_missing: "Instala la CLI o elige otro agente. En Ajustes, en Proveedores, ves cuáles hay.",
  internal: "Es un fallo de AgentForge. Vuelve a intentarlo y, si se repite, guarda el archivo core.log de la carpeta de datos.",
};

/** Lo que se puede hacer con un botón, además de leer el consejo. */
export type ErrorAction = "settings" | "terminal" | "retry";

export const COMMAND_ACTION: Partial<Record<ErrorCode, ErrorAction>> = {
  provider_missing: "settings",
};

/** El botón de un turno fallido. Sin sesión, una terminal para iniciarla; si no, volver a intentarlo. */
export const FAILURE_ACTION: Record<ProviderErrorKind, ErrorAction> = {
  auth: "terminal",
  rate_limit: "settings",
  overloaded: "retry",
  network: "retry",
  protocol: "retry",
  other: "retry",
};

export const ACTION_LABEL: Record<ErrorAction, string> = {
  settings: "Abrir Ajustes",
  terminal: "Abrir terminal",
  retry: "Reintentar",
};

export type Problem = { text: string; action?: ErrorAction };

/** Lo que hay que saber de un turno que no acabó bien, con su botón. */
export function turnProblem(turn: TurnState, agent: string): Problem | null {
  switch (turn.state) {
    case "failed":
      return { text: turn.message, action: FAILURE_ACTION[turn.kind] };
    case "interrupted":
      return { text: `El núcleo se cerró durante este turno. Puedes seguir: ${agent} retoma la conversación.` };
    case "waiting_decision":
      return { text: `${agent} dejó de esperar tu respuesta. Responde a la tarjeta para seguir.` };
    default:
      return null;
  }
}

/** El texto del último mensaje del usuario: es lo que reenvía «Reintentar». */
export function lastUserText(messages: Mensaje[] | undefined): string | null {
  const message = messages?.findLast((candidate) => candidate.autor.tipo === "usuario");
  const text = message?.partes
    .map((parte) => (parte.tipo === "text" ? parte.texto : ""))
    .join("")
    .trim();
  return text || null;
}

/** El error de una orden con su consejo, o nada si no lo es. */
export function commandProblem(result: CommandResult): Problem | null {
  if (result.type !== "error") return null;
  const cause = result.message.trim().replace(/\.+$/, "");
  const action = COMMAND_ACTION[result.code];
  return {
    text: `${cause.charAt(0).toUpperCase()}${cause.slice(1)}. ${COMMAND_ADVICE[result.code]}`,
    ...(action && { action }),
  };
}
