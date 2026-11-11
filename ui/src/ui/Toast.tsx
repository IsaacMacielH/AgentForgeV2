// Avisos (inventory.md, 13): región «Notificaciones» fija abajo a la derecha, de 384 px, apilada. Cada aviso
// se va solo tras su duración, que se para mientras el ratón o el foco están encima; los errores se anuncian
// con `role="alert"`, el resto con `role="status"`.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useReducer, useRef } from "react";
import { IconClose } from "../icons";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import { emptyToasts, type Toast, type ToastInput, toastReducer } from "./toasts";

const ToastContext = createContext<(toast: ToastInput) => void>(() => {});

/** Muestra un aviso. Fuera de `ToastProvider` no hace nada. */
export function useToast() {
  return useContext(ToastContext);
}

const TONE: Record<Toast["tone"], string> = {
  neutral: "",
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-error",
};

function ToastView({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const start = useCallback(() => {
    if (toast.duration === null) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => dismiss.current(), toast.duration);
  }, [toast.duration]);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
  };
  useEffect(() => {
    start();
    return stop;
  }, [start]);

  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      data-testid="toast"
      onPointerEnter={stop}
      onPointerLeave={start}
      onFocus={stop}
      onBlur={start}
      className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-glass-border bg-glass p-3 shadow-menu"
    >
      {toast.tone !== "neutral" && <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${TONE[toast.tone]}`} />}
      <div className="min-w-0 flex-1">
        <p className="text-base text-foreground">{toast.title}</p>
        {toast.description && <p className="mt-0.5 text-sm text-secondary-foreground">{toast.description}</p>}
        {toast.action && (
          <Button
            variant="ghost"
            className="mt-2 -ml-2.5"
            onClick={() => {
              toast.action?.onAction();
              onDismiss();
            }}
          >
            {toast.action.label}
          </Button>
        )}
      </div>
      <IconButton label="Cerrar el aviso" size={20} tone="muted" tooltip={false} onClick={onDismiss}>
        <IconClose size={14} />
      </IconButton>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(toastReducer, emptyToasts);
  const add = useCallback((toast: ToastInput) => dispatch({ type: "add", toast }), []);
  return (
    <ToastContext.Provider value={add}>
      {children}
      <section
        aria-label="Notificaciones"
        className="pointer-events-none fixed right-4 bottom-4 z-(--z-toast) flex w-96 max-w-[calc(100vw-32px)] flex-col gap-2"
      >
        {state.toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} onDismiss={() => dispatch({ type: "dismiss", id: toast.id })} />
        ))}
      </section>
    </ToastContext.Provider>
  );
}
