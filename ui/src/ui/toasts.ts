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
  /** Haciendo su salida (motion.md, 300 ms): ya no cuenta ni se puede usar, y luego se quita. */
  leaving?: boolean;
};

export type ToastInput = Omit<Toast, "id" | "tone" | "duration"> & {
  tone?: ToastTone;
  duration?: number | null;
};

/** ~estimado: la referencia no dice cuánto duran ni cuántos se apilan. */
export const TOAST_DURATION = 5000;
export const TOAST_LIMIT = 3;
/** Lo que dura la salida de un aviso (motion.md, «Toast»: opacidad y transformación en 300 ms). */
export const TOAST_LEAVE_MS = 300;

export type ToastState = { toasts: Toast[]; nextId: number };
export const emptyToasts: ToastState = { toasts: [], nextId: 1 };

/** `dismiss` empieza la salida; `remove` lo quita cuando la ha hecho. */
export type ToastEvent =
  | { type: "add"; toast: ToastInput }
  | { type: "dismiss"; id: number }
  | { type: "remove"; id: number };

const leave = (toast: Toast): Toast => (toast.leaving ? toast : { ...toast, leaving: true });

/** El último arriba de la pila; si se pasa del límite, sale el más viejo. */
export function toastReducer(state: ToastState, event: ToastEvent): ToastState {
  if (event.type === "remove") {
    return { ...state, toasts: state.toasts.filter((toast) => toast.id !== event.id) };
  }
  if (event.type === "dismiss") {
    return { ...state, toasts: state.toasts.map((toast) => (toast.id === event.id ? leave(toast) : toast)) };
  }
  const toast: Toast = {
    tone: "neutral",
    ...event.toast,
    duration: event.toast.duration === undefined ? TOAST_DURATION : event.toast.duration,
    id: state.nextId,
  };
  const toasts = [...state.toasts, toast];
  let over = toasts.filter((item) => !item.leaving).length - TOAST_LIMIT;
  return {
    toasts: toasts.map((item) => {
      if (over <= 0 || item.leaving) return item;
      over--;
      return leave(item);
    }),
    nextId: state.nextId + 1,
  };
}
