// Área con barra de desplazamiento superpuesta (interactions.md, «Desplazamiento»): carril de 12 px y
// pulgar de 6 px que solo se ven al pasar el ratón por el área o mientras se desplaza. No ocupa sitio: el
// contenido llega hasta el borde. La rueda, el teclado y el arrastre del pulgar desplazan igual.
import { type HTMLAttributes, type Ref, useCallback, useEffect, useRef, useState } from "react";

/** El pulgar no baja de esto, por largo que sea el contenido. ~estimado. */
const MIN_THUMB = 24;
/** Tras dejar de desplazar, el pulgar sigue a la vista este tiempo. ~estimado. */
const LINGER_MS = 800;

type Thumb = { size: number; offset: number } | null;

export function ScrollArea({
  className = "",
  viewportClassName = "",
  viewportRef,
  children,
  onScroll,
  ...viewport
}: HTMLAttributes<HTMLDivElement> & {
  /** Del contenedor: tamaño y posición. */
  className?: string;
  /** De lo que se desplaza: relleno, máscara… */
  viewportClassName?: string;
  viewportRef?: Ref<HTMLDivElement>;
  [data: `data-${string}`]: string | undefined;
}) {
  const element = useRef<HTMLDivElement | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<Thumb>(null);
  const [scrolling, setScrolling] = useState(false);
  const [dragging, setDragging] = useState(false);
  const linger = useRef<ReturnType<typeof setTimeout> | null>(null);

  const measure = useCallback(() => {
    const node = element.current;
    const rail = track.current;
    if (!node || !rail) return;
    const { scrollTop, scrollHeight, clientHeight } = node;
    if (scrollHeight <= clientHeight + 1) {
      setThumb(null);
      return;
    }
    const length = rail.clientHeight;
    const size = Math.max(MIN_THUMB, (clientHeight / scrollHeight) * length);
    const offset = (scrollTop / (scrollHeight - clientHeight)) * (length - size);
    setThumb((old) => (old && old.size === size && old.offset === offset ? old : { size, offset }));
  }, []);

  // Lo que cambia el tamaño del contenido (mensajes que llegan, filas que se pliegan) mueve el pulgar.
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(node);
      for (const child of node.children) sizes.observe(child);
      measure();
    };
    const children = new MutationObserver(watch);
    children.observe(node, { childList: true });
    watch();
    return () => {
      sizes.disconnect();
      children.disconnect();
      if (linger.current) clearTimeout(linger.current);
    };
  }, [measure]);

  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      element.current = node;
      if (typeof viewportRef === "function") viewportRef(node);
      else if (viewportRef) (viewportRef as { current: HTMLDivElement | null }).current = node;
    },
    [viewportRef],
  );

  const scrolled = (event: React.UIEvent<HTMLDivElement>) => {
    measure();
    setScrolling(true);
    if (linger.current) clearTimeout(linger.current);
    linger.current = setTimeout(() => setScrolling(false), LINGER_MS);
    onScroll?.(event);
  };

  /** Arrastrar el pulgar: cada píxel del carril es su parte del contenido. */
  const dragThumb = (event: React.PointerEvent<HTMLDivElement>) => {
    const node = element.current;
    const rail = track.current;
    if (!node || !rail || !thumb || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
    const startY = event.clientY;
    const startTop = node.scrollTop;
    const ratio = (node.scrollHeight - node.clientHeight) / Math.max(1, rail.clientHeight - thumb.size);
    const move = (next: PointerEvent) => {
      node.scrollTop = startTop + (next.clientY - startY) * ratio;
    };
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

  /** Un clic en el carril avanza una página hacia donde se pulsó. */
  const pageTo = (event: React.PointerEvent<HTMLDivElement>) => {
    const node = element.current;
    if (!node || !thumb || event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    const below = event.clientY - box.top > thumb.offset + thumb.size;
    node.scrollBy({ top: (below ? 1 : -1) * node.clientHeight * 0.9 });
  };

  return (
    <div className={`scroll-area group/scroll relative ${className}`}>
      <div
        {...viewport}
        ref={setRefs}
        onScroll={scrolled}
        className={`scroll-viewport h-full overflow-y-auto ${viewportClassName}`}
      >
        {children}
      </div>
      <div
        ref={track}
        aria-hidden
        data-visible={thumb !== null && (scrolling || dragging) ? "" : undefined}
        className={`scroll-track absolute inset-y-0 right-0 w-3 ${thumb ? "" : "pointer-events-none"}`}
        onPointerDown={pageTo}
      >
        {thumb && (
          <div
            className="scroll-thumb absolute right-[3px] w-1.5 rounded-full"
            style={{ height: thumb.size, transform: `translateY(${thumb.offset}px)` }}
            onPointerDown={dragThumb}
          />
        )}
      </div>
    </div>
  );
}
