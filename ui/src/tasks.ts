// Las tareas delegadas, para mostrarlas. Sin lógica de orquestación: esa vive en el núcleo.
import type { EstadoTarea } from "./generated/EstadoTarea";
import type { Tarea } from "./generated/Tarea";

export const TASK_STATE: Record<EstadoTarea, string> = {
  esperando: "Espera a otra tarea",
  en_cola: "En cola",
  en_curso: "Trabajando",
  terminada: "Terminada",
  fallida: "Falló",
  cancelada: "Cancelada",
};

export function isFinished(state: EstadoTarea): boolean {
  return state === "terminada" || state === "fallida" || state === "cancelada";
}

/** La tarea de un hilo de worker. */
export function taskOfConversation(tasks: Tarea[], conversation: string | undefined): Tarea | undefined {
  return tasks.find((task) => task.conversacion === conversation);
}

/** Cómo se nombra un worker: por su rol y, sin rol, por su CLI. */
export function workerName(task: Tarea | undefined, cli: string): string {
  return task?.rol ?? cli;
}
