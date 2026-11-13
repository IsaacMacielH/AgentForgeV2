// La cola de mensajes, vista desde la ventana: la guarda y la entrega el núcleo (OC-02); aquí solo se
// decide cómo se pinta.
import type { TurnState } from "./generated/TurnState";

/** Lo más largo que se ve de un mensaje en la franja de la cola. */
const PREVIEW_LIMIT = 120;

/** La cola está parada y el usuario puede pedir que se entregue. */
export function queueHeld(turn: TurnState, queued: number): boolean {
  return queued > 0 && turn.state !== "running" && turn.state !== "queued" && turn.state !== "waiting_decision";
}

/** Una línea para la franja: el texto en una sola línea, cortado a 120 caracteres con «…». */
export function queuedPreview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > PREVIEW_LIMIT ? `${line.slice(0, PREVIEW_LIMIT - 1)}…` : line;
}
