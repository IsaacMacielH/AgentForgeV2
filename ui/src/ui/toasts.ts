// La pila de avisos (toasts) abajo a la derecha (inventory.md, 13). Sin DOM: lo prueba Vitest.

export type ToastTone = "neutral" | "success" | "warning" | "error";

export type Toast = {
  id: number;
  title: string;
  description?: string;
  tone: ToastTone;
  action?: { label: string; onAction: () => void };
  /** Milisegundos a la vista; `null` se queda hasta cerrarlo. */
  duration: number | null;
};

export type ToastInput = Omit<Toast, "id" | "tone" | "duration"> & {
  tone?: ToastTone;
  duration?: number | null;
};

/** ~estimado: la referencia no dice cuánto duran ni cuántos se apilan. */
export const TOAST_DURATION = 5000;
export const TOAST_LIMIT = 3;

export type ToastState = { toasts: Toast[]; nextId: number };
export const emptyToasts: ToastState = { toasts: [], nextId: 1 };

export type ToastEvent = { type: "add"; toast: ToastInput } | { type: "dismiss"; id: number };

/** El último arriba de la pila; si se pasa del límite, se va el más viejo. */
export function toastReducer(state: ToastState, event: ToastEvent): ToastState {
  if (event.type === "dismiss") {
    return { ...state, toasts: state.toasts.filter((toast) => toast.id !== event.id) };
  }
  const toast: Toast = {
    tone: "neutral",
    ...event.toast,
    duration: event.toast.duration === undefined ? TOAST_DURATION : event.toast.duration,
    id: state.nextId,
  };
  return { toasts: [...state.toasts, toast].slice(-TOAST_LIMIT), nextId: state.nextId + 1 };
}
