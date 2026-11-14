// Ajustes → Uso (fase OC-22): por cada CLI, cada ventana de uso que informa con su barra, cuándo se reinicia
// y si, al ritmo que llevas, se agota antes. Solo con lo que la CLI ya dijo: no se consulta ningún servicio.
// El cálculo está en `pace.ts`; aquí solo se pinta.
import { type JSX, useEffect, useState } from "react";
import type { LimiteUso } from "./generated/LimiteUso";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { paceOf, paceText, resetsIn } from "./pace";
import { Group } from "./Settings";
import { Button } from "./ui/Button";
import { ago } from "./when";

export function UsageSettings({ providers, onRefresh }: { providers: ProviderInfo[]; onRefresh: () => void }): JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <div className="mt-6">
        <Button variant="secondary" data-testid="usage-refresh" onClick={onRefresh}>
          Actualizar
        </Button>
      </div>
      {providers.map((provider) => (
        <ProviderUsage key={provider.id} provider={provider} now={now} />
      ))}
    </>
  );
}

function ProviderUsage({ provider, now }: { provider: ProviderInfo; now: number }) {
  return (
    <Group title={provider.nombre} testId="usage-provider">
      {!provider.informa_limites ? (
        <p className="px-4 py-3 text-base text-secondary-foreground">{provider.nombre} no informa de sus límites.</p>
      ) : provider.limites.length === 0 ? (
        <p className="px-4 py-3 text-base text-secondary-foreground">
          Todavía no hay datos: aparecen tras el primer turno con {provider.nombre}.
        </p>
      ) : (
        provider.limites.map((limite) => (
          <UsageWindow key={limite.etiqueta} limite={limite} provider={provider.nombre} now={now} />
        ))
      )}
      {provider.limites_ms !== null && (
        <p className="px-4 py-2 text-sm text-muted-foreground">Leído {ago(provider.limites_ms, now)}</p>
      )}
    </Group>
  );
}

function UsageWindow({ limite, provider, now }: { limite: LimiteUso; provider: string; now: number }) {
  const pace = paceOf(limite, now);
  const reset = resetsIn(limite, now);
  const warn = limite.alcanzado || pace?.state === "over";
  const filled = limite.usado_pct ?? (limite.alcanzado ? 100 : 0);
  const details: JSX.Element[] = [];
  if (limite.alcanzado) {
    details.push(
      <span key="reached" className="text-warning">
        Límite alcanzado
      </span>,
    );
  }
  if (reset) details.push(<span key="reset">Se reinicia {reset}</span>);
  if (pace) details.push(<span key="pace">{paceText(pace)}</span>);
  return (
    <div data-testid="usage-window" className="px-4 py-3">
      <div className="flex items-baseline gap-4">
        <p className="min-w-0 flex-1 text-base text-foreground">{limite.etiqueta}</p>
        {limite.usado_pct !== null && (
          <span className="shrink-0 text-base text-secondary-foreground tabular-nums">{limite.usado_pct} %</span>
        )}
      </div>
      <div
        role="progressbar"
        aria-label={`${provider}, ${limite.etiqueta}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={limite.usado_pct ?? undefined}
        className="relative mt-2 h-1.5 rounded-full bg-secondary"
      >
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${warn ? "bg-warning" : "bg-primary"}`}
          style={{ width: `${Math.min(100, filled)}%` }}
        />
        {pace && (
          <span
            aria-hidden
            data-testid="usage-expected"
            className="absolute -inset-y-0.5 w-px bg-foreground"
            style={{ left: `${pace.expected}%` }}
          />
        )}
      </div>
      {details.length > 0 && (
        <p className="mt-1.5 text-sm text-muted-foreground">
          {details.flatMap((part, index) => (index === 0 ? [part] : [" · ", part]))}
        </p>
      )}
    </div>
  );
}
