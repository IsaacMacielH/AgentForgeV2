// Divisor redimensionable (interactions.md, «Redimensionado»): 8 px de zona activa y, al pasar el ratón,
// una línea de 1,5 px con brillo que aparece a los 60 ms (motion.md). Con el teclado, las flechas mueven un
// paso (con Mayúsculas, un paso largo), Inicio y Fin van a los extremos e Intro vuelve al valor por defecto.
import { useState } from "react";

export function Sash({
  orientation,
  label,
  testId,
  value,
  min,
  max,
  valueText,
  resting = false,
  className = "",
  onDrag,
  onStep,
  onEdge,
  onReset,
}: {
  /** `vertical`: separa izquierda y derecha y se arrastra en horizontal. */
  orientation: "vertical" | "horizontal";
  label: string;
  testId?: string;
  value: number;
  min: number;
  max: number;
  valueText?: string;
  /** Línea fina también en reposo, entre paneles. La barra lateral no la lleva. */
  resting?: boolean;
  className?: string;
  /** Cada movimiento del puntero mientras se arrastra. */
  onDrag: (event: PointerEvent) => void;
  onStep: (direction: -1 | 1, large: boolean) => void;
  onEdge?: (edge: "min" | "max") => void;
  onReset?: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const vertical = orientation === "vertical";

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
    const move = (next: PointerEvent) => onDrag(next);
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      setDragging(false);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };

  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const back = vertical ? "ArrowLeft" : "ArrowUp";
    const ahead = vertical ? "ArrowRight" : "ArrowDown";
    if (event.key === back || event.key === ahead) onStep(event.key === back ? -1 : 1, event.shiftKey);
    else if (event.key === "Home" && onEdge) onEdge("min");
    else if (event.key === "End" && onEdge) onEdge("max");
    else if (event.key === "Enter" && onReset) onReset();
    else return;
    event.preventDefault();
  };

  return (
    <div className={`relative shrink-0 ${vertical ? "w-px" : "h-px"} ${resting ? "bg-border" : ""} ${className}`}>
      {/* biome-ignore lint: un separador con valor es interactivo (ARIA «separator» enfocable). */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={orientation}
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={Math.round(min)}
        aria-valuemax={Math.round(max)}
        aria-valuetext={valueText}
        data-testid={testId}
        data-dragging={dragging || undefined}
        className={`sash absolute z-50 outline-none ${
          vertical
            ? "inset-y-0 left-1/2 w-2 -translate-x-1/2 cursor-col-resize"
            : "inset-x-0 top-1/2 h-2 -translate-y-1/2 cursor-row-resize"
        }`}
        data-orientation={orientation}
        onPointerDown={startDrag}
        onKeyDown={keyDown}
        onDoubleClick={onReset}
      >
        <span aria-hidden className="sash-line" />
      </div>
    </div>
  );
}
