// Inicio (inventory.md, 5): una conversación sin mensajes enseña la marca atenuada de 64 px y el saludo de
// 24/32, centrados sobre el compositor. El brillo radial lo pone quien la contiene (`home-glow`).
import type { ReactNode } from "react";

/** La marca de AgentForge: el monograma, hasta que haya logo (icons.md, «Marca de AgentForge»). */
export function HomeMark() {
  return (
    <span
      aria-hidden
      className="home-mark axes-ui flex h-16 items-center text-[64px] leading-none font-bold tracking-tight text-foreground select-none"
    >
      AF
    </span>
  );
}

export function Home({ children }: { children?: ReactNode }) {
  return (
    <div data-testid="home" className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6">
      <HomeMark />
      <h2 className="axes-ui mt-14 text-center text-3xl font-normal tracking-[-0.36px] text-foreground">
        ¿Qué construimos hoy?
      </h2>
      {children}
    </div>
  );
}
