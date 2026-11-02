// Las tareas delegadas, para mostrarlas. Sin lógica de orquestación: esa vive en el núcleo.
import type { EstadoTarea } from "./generated/EstadoTarea";
import type { ProviderInfo } from "./generated/ProviderInfo";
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

/** Las CLIs que se pueden elegir como workers: las que no faltan. */
export function workerChoices(providers: ProviderInfo[]): ProviderInfo[] {
  return providers.filter((provider) => provider.estado !== "sin_instalar");
}

/** Si una CLI puede trabajar. Sin elegir ninguna, pueden todas. */
export function canWork(chosen: string[], agent: string): boolean {
  return chosen.length === 0 || chosen.includes(agent);
}

/** Marca o desmarca una CLI. Con todas marcadas, vuelve a «todas»; ninguna no se admite. */
export function toggleWorker(chosen: string[], all: string[], agent: string): string[] {
  const current = chosen.length === 0 ? all : chosen;
  const next = current.includes(agent)
    ? current.filter((candidate) => candidate !== agent)
    : [...current, agent];
  if (next.length === 0) return current;
  return all.every((candidate) => next.includes(candidate)) ? [] : all.filter((candidate) => next.includes(candidate));
}
