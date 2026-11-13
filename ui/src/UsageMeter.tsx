// El consumo en el compositor (fase OC-09): una píldora con cuánto ocupa la ventana de contexto (o los
// tokens, si la CLI no da la ventana) y, al pulsarla, el detalle: el contexto con su barra, lo que lleva
// consumido la conversación y lo que gastó el último turno. Los datos los manda el núcleo (fase OC-08).
import { type JSX, type ReactNode, useRef, useState } from "react";
import type { UsoConversacion } from "./generated/UsoConversacion";
import type { UsoTurno } from "./generated/UsoTurno";
import { pickerPill } from "./Composer";
import { Popover } from "./ui/Popover";
import { contextLevel, contextPercent, formatCost, formatTokens, meterLabel } from "./usage";

/** Una fila del detalle: el rótulo a la izquierda y el dato a la derecha. */
function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div data-testid={testId} className="flex items-center justify-between gap-3">
      <span className="text-secondary-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Un bloque del detalle con su rótulo. */
function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="axes-ui text-sm text-muted-foreground">{label}</h3>
      {children}
    </section>
  );
}

/** Un dato del turno que la CLI pudo no dar. */
const maybe = (value: number | null, format: (value: number) => string) => (value === null ? "—" : format(value));

export function UsageMeter({
  uso,
  ultimo,
  agente,
  sinDatos,
}: {
  uso: UsoConversacion;
  /** El consumo del último turno que lo informó. */
  ultimo: UsoTurno | null;
  /** El nombre de la CLI, para los textos. */
  agente: string;
  /** La CLI no informa de su consumo (Agy). */
  sinDatos: boolean;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (uso.turnos === 0 && !sinDatos) return null;

  const percent = sinDatos ? null : contextPercent(uso);
  const level = percent === null ? "ok" : contextLevel(percent);
  const label = sinDatos ? "Sin datos" : meterLabel(uso);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-testid="usage-meter"
        aria-label="Consumo de la conversación"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
          }
        }}
        className={`${pickerPill} shrink! text-sm ${level === "ok" ? "" : "text-warning"}`}
      >
        <span className="truncate tabular-nums">{label}</span>
      </button>
      {open && (
        <Popover
          label="Consumo de la conversación"
          testId="usage-panel"
          anchorRef={trigger}
          side="top"
          width={300}
          onClose={() => setOpen(false)}
          className="gap-3 p-3"
        >
          {sinDatos ? (
            <p className="text-secondary-foreground">{agente} no informa de su consumo.</p>
          ) : (
            <>
              {percent !== null && (
                <Block label="Contexto">
                  <div className="h-1 overflow-hidden rounded-full bg-secondary">
                    <div
                      className={`h-full rounded-full ${level === "ok" ? "bg-primary" : "bg-warning"}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <p data-testid="usage-context" className="tabular-nums">
                    {formatTokens(uso.contexto_tokens ?? 0)} de {formatTokens(uso.contexto_ventana ?? 0)} · {percent} %
                  </p>
                  {level === "full" && (
                    <p className="text-warning">Queda poco sitio: conviene empezar otra conversación.</p>
                  )}
                </Block>
              )}
              <Block label="Esta conversación">
                <Row label="Entrada" value={formatTokens(uso.tokens_entrada)} testId="usage-in" />
                <Row label="Salida" value={formatTokens(uso.tokens_salida)} testId="usage-out" />
                {uso.coste_micro_usd > 0 && (
                  <Row label="Coste" value={formatCost(uso.coste_micro_usd)} testId="usage-cost" />
                )}
                <Row label="Turnos" value={String(uso.turnos)} testId="usage-turns" />
              </Block>
              {ultimo !== null && (
                <Block label="Último turno">
                  <Row label="Entrada" value={maybe(ultimo.tokens_entrada, formatTokens)} />
                  <Row label="Salida" value={maybe(ultimo.tokens_salida, formatTokens)} />
                  <Row label="Coste" value={maybe(ultimo.coste_micro_usd, formatCost)} />
                </Block>
              )}
            </>
          )}
        </Popover>
      )}
    </>
  );
}
