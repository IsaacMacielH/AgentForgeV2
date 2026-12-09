// Cuándo se puede enviar ahora, en caliente, durante el turno en curso (`PP-10`): turno corriendo,
// proveedor que lo admite y conversación que no es el hilo de un worker (solo lectura, Q24).
import type { TurnState } from "./generated/TurnState";

export interface SteerContext {
    /** El estado del turno ahora mismo. */
    turn: TurnState;
    /** Si el proveedor activo admite inyectar en caliente (`ProviderInfo.admite_steer`). */
    admiteSteer: boolean | undefined;
    /** Si es el hilo de un worker de Orquestar o de un hormiguero: de solo lectura. */
    esWorker: boolean;
}

/**
 * Si el compositor debe ofrecer **Enviar ahora**: solo con el turno en `running` (con el turno en
 * cola, esperando una tarjeta o terminado, Enter sigue encolando o se responde la tarjeta),
 * con un proveedor que lo admite y fuera de un hilo de worker.
 */
export function canSteerNow(context: SteerContext): boolean {
    return context.turn.state === "running" && context.admiteSteer === true && !context.esWorker;
}
