// Tooltip (inventory.md, 13): píldora de radio 16 con el nombre y, si lo hay, el atajo en tono tenue. Aparece
// al dejar el ratón encima un momento o al llegar con el teclado, y se va al salir, al pulsar o con Escape.
// motion.md no tiene fila para el tooltip: entra con su `fade-in` de las apariciones (200 ms) y se va sin
// transición, como lo que no declara salida.
import {
  cloneElement,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Kbd } from "./Kbd";
import { place, type Side } from "./position";

/** ~estimado: la referencia no dice cuánto espera. Si otro tooltip se acaba de ver, no espera. */
const DELAY_MS = 600;
const WARM_MS = 300;
let lastHidden = 0;
/** El que está a la vista: solo hay uno, y al salir otro (el del ratón y el del foco) se va el anterior. */
let hideShown: (() => void) | null = null;

type TriggerProps = {
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  "aria-describedby"?: string;
};

export function Tooltip({
  content,
  shortcut,
  side = "bottom",
  children,
}: {
  content: string;
  shortcut?: string;
  side?: Side;
  children: ReactElement<TriggerProps>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);

  const show = (element: HTMLElement, now: boolean) => {
    anchor.current = element;
    if (timer.current) clearTimeout(timer.current);
    if (now || Date.now() - lastHidden < WARM_MS) setOpen(true);
    else timer.current = setTimeout(() => setOpen(true), DELAY_MS);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen((was) => {
      if (was) lastHidden = Date.now();
      return false;
    });
    setSpot(null);
  };

  useEffect(() => {
    if (!open) return;
    const mine = () => hide();
    hideShown?.();
    hideShown = mine;
    return () => {
      if (hideShown === mine) hideShown = null;
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return;
    const box = anchor.current.getBoundingClientRect();
    const size = tip.current.getBoundingClientRect();
    const at = place(box, size, { width: window.innerWidth, height: window.innerHeight }, { side, align: "center", offset: 6 });
    setSpot({ x: at.x, y: at.y });
  }, [open, side]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [open]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const props = children.props;
  const trigger = cloneElement(children, {
    "aria-describedby": open ? id : props["aria-describedby"],
    onPointerEnter: (event) => {
      props.onPointerEnter?.(event);
      if (event.pointerType === "mouse") show(event.currentTarget, false);
    },
    onPointerLeave: (event) => {
      props.onPointerLeave?.(event);
      hide();
    },
    onPointerDown: (event) => {
      props.onPointerDown?.(event);
      hide();
    },
    onFocus: (event) => {
      props.onFocus?.(event);
      // Solo con el teclado: un clic también enfoca y no debe sacar el tooltip.
      if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget, true);
    },
    onBlur: (event) => {
      props.onBlur?.(event);
      hide();
    },
  });

  return (
    <>
      {trigger}
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            data-placed={spot ? "" : undefined}
            style={{ left: spot?.x ?? 0, top: spot?.y ?? 0, visibility: spot ? "visible" : "hidden" }}
            className="tooltip pointer-events-none fixed z-(--z-tooltip) flex items-center gap-2 rounded-nux-lg border border-glass-border bg-glass px-2 py-1 text-sm whitespace-nowrap text-foreground shadow-tooltip"
          >
            {content}
            {shortcut && <Kbd keys={shortcut} />}
          </div>,
          document.body,
        )}
    </>
  );
}
