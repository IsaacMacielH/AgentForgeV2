// Salidas (motion.md): lo que se cierra se desmonta en el acto, así el foco, el teclado y los tests ven
// enseguida el estado nuevo. Lo que se ve salir es una copia muda de su DOM, inerte y sin rol, id ni
// testid, que hace la animación de `[data-leaving]` de motion.css y se quita al acabarla.
import { type RefObject, useLayoutEffect } from "react";

/** Si la ventana pide menos movimiento: lo decide theme/motion.ts y lo deja en `data-motion`. */
export function reducedMotion(): boolean {
  return document.documentElement.dataset.motion === "reduce";
}

/** Si `animationend` no llega (la ventana oculta no anima), la copia se quita igual. */
const LEAVE_LIMIT_MS = 400;

type Pending = { node: HTMLElement; copy: HTMLElement; scrollTop: number };
let pending: Pending[] = [];

const MUTE = ["id", "role", "data-testid", "aria-label", "aria-labelledby", "aria-describedby", "name", "for"];

function mute(copy: HTMLElement) {
  for (const element of [copy, ...Array.from(copy.querySelectorAll<HTMLElement>("*"))]) {
    for (const name of MUTE) element.removeAttribute(name);
    element.removeAttribute("tabindex");
  }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.style.pointerEvents = "none";
}

function flush() {
  const batch = pending;
  pending = [];
  for (const entry of batch) {
    // Sigue en la página: no se cerró (StrictMode desmonta y vuelve a montar) o se movió.
    if (entry.node.isConnected) continue;
    // Si sale a la vez algo que la contiene (el submenú dentro de su menú), su copia ya la lleva.
    if (batch.some((other) => other !== entry && !other.node.isConnected && other.node.contains(entry.node))) continue;
    const { copy } = entry;
    mute(copy);
    copy.dataset.leaving = "";
    document.body.append(copy);
    copy.scrollTop = entry.scrollTop;
    if (getComputedStyle(copy).animationName === "none") {
      copy.remove();
      continue;
    }
    const done = () => copy.remove();
    copy.addEventListener("animationend", (event) => event.target === copy && done());
    setTimeout(done, LEAVE_LIMIT_MS);
  }
}

/**
 * Al desmontarse lo que lleva `ref` (o al cambiar `key` y desaparecer), una copia hace su salida. Con
 * movimiento reducido no hay copia.
 */
export function useLeave(ref: RefObject<HTMLElement | null>, key: unknown = null) {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    return () => {
      if (!node.isConnected || reducedMotion()) return;
      // Se copia ahora, mientras sigue en la página con su estado; se decide en la microtarea, cuando React
      // ya lo ha quitado o no.
      if (pending.length === 0) queueMicrotask(flush);
      pending.push({ node, copy: node.cloneNode(true) as HTMLElement, scrollTop: node.scrollTop });
    };
  }, [ref, key]);
}
