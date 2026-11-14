// El diálogo del objetivo (fase OC-28): cambiar su texto y su presupuesto, o quitarlo. Guardar lo fija de nuevo
// con `set_goal`, que sustituye al objetivo y pone sus contadores a cero: es lo decidido. Un objetivo cumplido
// solo se mira o se quita.
import { type JSX, useState } from "react";
import type { Objetivo } from "./generated/Objetivo";
import { goalBudgetText, parseBudget } from "./goals";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";

const area =
  "block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border read-only:opacity-70";

export function GoalDialog({
  objetivo,
  onSave,
  onRemove,
  onClose,
}: {
  objetivo: Objetivo;
  /** Fija el objetivo con ese texto y ese presupuesto. Devuelve el error, o `null`. */
  onSave: (texto: string, presupuesto: number | null) => Promise<string | null>;
  onRemove: () => void;
  onClose: () => void;
}): JSX.Element {
  const [texto, setTexto] = useState(objetivo.texto);
  const [presupuesto, setPresupuesto] = useState(
    objetivo.presupuesto_tokens === null ? "" : String(objetivo.presupuesto_tokens),
  );
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const done = objetivo.estado === "cumplido";

  const save = async () => {
    const budget = parseBudget(presupuesto);
    if (!budget.ok) {
      setBudgetError(budget.error);
      return;
    }
    setSaving(true);
    const error = await onSave(texto, budget.value);
    setSaving(false);
    if (error) setCoreError(error);
    else onClose();
  };

  return (
    <Dialog
      testId="goal-dialog"
      title="Objetivo"
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button size="md" variant="destructive" data-testid="goal-remove" onClick={onRemove} className="mr-auto">
            Quitar el objetivo
          </Button>
          <Button size="md" variant="ghost" data-testid="goal-cancel" onClick={onClose}>
            {done ? "Cerrar" : "Cancelar"}
          </Button>
          {!done && (
            <Button size="md" variant="primary" data-testid="goal-save" disabled={saving} onClick={() => void save()}>
              Guardar
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Objetivo">
          <textarea
            data-testid="goal-text"
            data-autofocus=""
            rows={6}
            value={texto}
            readOnly={done}
            onChange={(event) => {
              setTexto(event.target.value);
              setCoreError(null);
            }}
            className={area}
          />
        </Field>
        <Field
          label="Presupuesto de tokens"
          hint="Vacío: sin tope. Cuando se gasta, el objetivo se detiene."
          error={budgetError ?? undefined}
        >
          <TextInput
            data-testid="goal-budget"
            inputMode="numeric"
            autoComplete="off"
            value={presupuesto}
            readOnly={done}
            onChange={(event) => {
              setPresupuesto(event.target.value);
              setBudgetError(null);
              setCoreError(null);
            }}
          />
        </Field>
        <div data-testid="goal-stats" className="flex flex-col gap-0.5 text-sm text-muted-foreground">
          <p>
            Continuaciones enviadas: {objetivo.continuaciones} de {objetivo.max_continuaciones}
          </p>
          <p>Tokens usados: {goalBudgetText(objetivo)}</p>
          {objetivo.nota && <p className="break-words">{objetivo.nota}</p>}
        </div>
        {coreError && (
          <p role="alert" data-testid="goal-error" className="text-sm text-error">
            {coreError}
          </p>
        )}
      </div>
    </Dialog>
  );
}
