// La franja del objetivo (fase OC-28): sobre el compositor, encima de la cola y del plan. Una fila con la diana
// (con el brillo de «Trabajando» mientras el auditor evalúa), el estado, la última nota, los tokens gastados y
// los mandos: pausar o reanudar, y editar. Pinta lo que manda el núcleo; no decide nada.
import type { JSX } from "react";
import type { Objetivo } from "./generated/Objetivo";
import { canResume, goalBudgetText, goalLabel, goalTone } from "./goals";
import { IconEdit, IconTarget } from "./icons";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";

/** El color del rótulo según el tono del objetivo. */
export const GOAL_TONE_CLASS: Record<ReturnType<typeof goalTone>, string> = {
  info: "text-primary",
  ok: "text-success",
  warn: "text-warning",
};

export function GoalStrip({
  objetivo,
  disabled,
  onPause,
  onResume,
  onEdit,
}: {
  objetivo: Objetivo;
  disabled: boolean;
  onPause: () => void;
  onResume: () => void;
  onEdit: () => void;
}): JSX.Element {
  const tone = GOAL_TONE_CLASS[goalTone(objetivo)];
  return (
    <div data-testid="goal-strip" data-state={objetivo.estado} className="mx-auto w-full max-w-[816px] px-6 pb-2">
      <section aria-label="Objetivo" className="rounded-lg border border-border bg-card py-1">
        <div className="flex min-h-8 min-w-0 items-center gap-2 pr-2 pl-3 text-sm">
          <IconTarget aria-hidden className={`shrink-0 ${tone} ${objetivo.auditando ? "shimmer" : ""}`} />
          <span data-testid="goal-state" className={`shrink-0 ${tone}`}>
            {goalLabel(objetivo)}
          </span>
          <span data-testid="goal-note" className="min-w-0 flex-1 truncate text-muted-foreground" title={objetivo.nota ?? undefined}>
            {objetivo.nota ?? ""}
          </span>
          <span data-testid="goal-budget-text" className="shrink-0 text-muted-foreground">
            {goalBudgetText(objetivo)}
          </span>
          {objetivo.estado === "activo" && (
            <Button variant="ghost" data-testid="goal-pause" disabled={disabled} onClick={onPause}>
              Pausar
            </Button>
          )}
          {canResume(objetivo) && (
            <Button variant="ghost" data-testid="goal-resume" disabled={disabled} onClick={onResume}>
              Reanudar
            </Button>
          )}
          <IconButton data-testid="goal-edit" size={24} label="Editar el objetivo" disabled={disabled} onClick={onEdit}>
            <IconEdit size={14} />
          </IconButton>
        </div>
      </section>
    </div>
  );
}
