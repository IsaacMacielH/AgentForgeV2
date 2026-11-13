// La franja del plan (fase OC-17): sobre el compositor, el plan del último turno del agente. Plegada resume
// cuántos pasos lleva y cuál está en curso; desplegada, la lista entera con el estado de cada paso. Abierta o
// cerrada es una preferencia de esta ventana.
import { type JSX, useState } from "react";
import type { PasoPlan } from "./generated/PasoPlan";
import { IconCheck, IconChevronDown, IconChevronUp } from "./icons";
import { planFinished, planProgress } from "./plan";
import { ScrollArea } from "./ui/ScrollArea";

const OPEN_KEY = "af.plan.abierto";

function loadOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === "true";
  } catch {
    return false;
  }
}

function saveOpen(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? "true" : "false");
  } catch {
    /* sin almacenamiento: vale para esta sesión */
  }
}

function StepIcon({ paso, running }: { paso: PasoPlan; running: boolean }) {
  if (paso.estado === "hecho") return <IconCheck size={14} className="text-muted-foreground" />;
  if (paso.estado === "en_curso") {
    // El punto lleva el brillo de «Trabajando» solo con el turno en marcha.
    return <span className={`size-2 rounded-full bg-current ${running ? "shimmer" : "text-foreground"}`} />;
  }
  return <span className="size-2.5 rounded-full border border-secondary-foreground" />;
}

const TEXT_CLASS: Record<PasoPlan["estado"], string> = {
  hecho: "text-muted-foreground line-through",
  en_curso: "text-foreground",
  pendiente: "text-secondary-foreground",
};

export function PlanStrip({ pasos, running }: { pasos: PasoPlan[]; running: boolean }): JSX.Element {
  const [open, setOpen] = useState(loadOpen);
  const { done, total, active } = planProgress(pasos);
  const finished = planFinished(pasos);
  const toggle = () => {
    setOpen(!open);
    saveOpen(!open);
  };

  return (
    <div data-testid="plan-strip" className="mx-auto w-full max-w-[816px] px-6 pb-2">
      <section aria-label="Plan del agente" className="rounded-lg border border-border bg-card py-1">
        <button
          type="button"
          aria-expanded={open}
          data-testid="plan-toggle"
          onClick={toggle}
          className="flex min-h-8 w-full min-w-0 items-center gap-2 px-3 text-left text-sm"
        >
          <span className="shrink-0 text-foreground">
            {finished ? "Plan · completado" : `Plan · ${done} de ${total}`}
          </span>
          {!finished && active && <span className="min-w-0 flex-1 truncate text-muted-foreground">{active.texto}</span>}
          <span aria-hidden className="ml-auto shrink-0 text-muted-foreground">
            {open ? <IconChevronUp /> : <IconChevronDown />}
          </span>
        </button>
        {open && (
          // Como mucho ocho pasos a la vista (8 × 32 px); el resto, desplazando.
          <ScrollArea viewportClassName="max-h-64">
            <ul role="list" className="flex flex-col">
              {pasos.map((paso, index) => (
                <li
                  key={index}
                  data-testid="plan-step"
                  data-state={paso.estado}
                  className="flex min-h-8 min-w-0 items-center gap-2 py-0.5 pr-3 pl-3"
                >
                  <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
                    <StepIcon paso={paso} running={running} />
                  </span>
                  <span className={`min-w-0 flex-1 break-words text-base ${TEXT_CLASS[paso.estado]}`}>{paso.texto}</span>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
      </section>
    </div>
  );
}
