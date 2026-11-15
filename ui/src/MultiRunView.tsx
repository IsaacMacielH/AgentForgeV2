// La vista de un multi-run: el encargo y una tarjeta por carril, para abrir cualquiera, conservar uno o
// descartarlos todos. Solo pinta: lo que enseña cada tarjeta lo calcula `laneSummary` (multirun.ts).
import { type JSX, useLayoutEffect, useRef, useState } from "react";
import { type Attention, dotClass } from "./attention";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { groupSettled, type LaneSummary } from "./multirun";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ScrollArea } from "./ui/ScrollArea";
import { Select } from "./ui/Select";

/** Lo que dice la tarjeta de su estado. Un carril que ya miraste y terminó también dice «Terminó». */
const STATE_LABEL: Record<Attention, string> = {
  working: "Trabajando",
  done: "Terminó",
  idle: "Terminó",
  blocked: "Te necesita",
  failed: "Falló",
  unknown: "Estado desconocido",
};

/** «Claude · sonnet», o solo la CLI con el modelo predeterminado. */
function laneName(summary: LaneSummary): string {
  return summary.model ? `${summary.agent} · ${summary.model}` : summary.agent;
}

function LaneCard({
  summary,
  onOpen,
  onKeep,
}: {
  summary: LaneSummary;
  onOpen: () => void;
  onKeep: () => void;
}) {
  // En reposo no hay punto en la barra lateral; aquí sí, para que «Terminó» se vea igual siempre.
  const dot = dotClass(summary.attention) || "bg-success";
  return (
    <article
      data-testid="lane-card"
      data-conversation={summary.conversation}
      data-attention={summary.attention}
      aria-label={laneName(summary)}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-card-border bg-card p-4"
    >
      <header className="flex min-w-0 items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-base font-medium">{laneName(summary)}</h3>
        <span data-testid="lane-state" className="flex shrink-0 items-center gap-1.5 text-sm text-secondary-foreground">
          <span aria-hidden className={`size-2 rounded-full ${dot}`} />
          {STATE_LABEL[summary.attention]}
        </span>
      </header>
      <p data-testid="lane-text" className="min-h-10 text-base break-words text-secondary-foreground">
        {summary.lastText || <span className="text-muted-foreground">Aún no ha respondido.</span>}
      </p>
      {summary.filesChanged !== null && (
        <p data-testid="lane-files" className="text-sm text-muted-foreground">
          {summary.filesChanged === 1 ? "1 archivo cambiado" : `${summary.filesChanged} archivos cambiados`}
        </p>
      )}
      {summary.error && (
        <p data-testid="lane-error" className="text-sm break-words text-warning">
          {summary.error}
        </p>
      )}
      <footer className="mt-auto flex items-center justify-end gap-2">
        <Button variant="secondary" data-testid="lane-open" onClick={onOpen}>
          Abrir
        </Button>
        <Button variant="primary" data-testid="lane-keep" onClick={onKeep}>
          Conservar este
        </Button>
      </footer>
    </article>
  );
}

export function MultiRunView(props: {
  group: GrupoParalelo;
  summaries: LaneSummary[];
  providers?: ProviderInfo[];
  onOpen: (conversation: string) => void;
  onKeep: (conversation: string) => void;
  onDiscard: () => void;
  onFuse?: (agente: string, modelo: string | null) => Promise<void> | void;
}): JSX.Element {
  const { group, summaries, providers = [], onOpen, onKeep, onDiscard, onFuse } = props;
  // Qué carril se va a conservar, mientras se confirma.
  const [keeping, setKeeping] = useState<LaneSummary | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [fusing, setFusing] = useState(false);

  const usable = providers.filter((p) => p.estado !== "sin_instalar" && p.estado !== "sin_sesion");
  const defaultAgent = usable[0]?.id ?? providers[0]?.id ?? "claude";
  const [fuseAgent, setFuseAgent] = useState(defaultAgent);
  const [fuseModel, setFuseModel] = useState<string | null>(null);

  const selectedProvider = providers.find((known) => known.id === fuseAgent);
  const agentOptions = providers.map((provider) => ({ value: provider.id, label: provider.nombre }));
  const modelOptions = [
    { value: "", label: "El predeterminado" },
    ...(selectedProvider?.modelos ?? []).map((model) => ({ value: model.id, label: model.nombre })),
  ];

  // El encargo se pliega a 4 líneas; el botón solo sale si de verdad no cabe.
  const [briefOpen, setBriefOpen] = useState(false);
  const [briefLong, setBriefLong] = useState(false);
  const brief = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const element = brief.current;
    if (!element || briefOpen) return;
    setBriefLong(element.scrollHeight > element.clientHeight + 1);
  }, [group.encargo, briefOpen]);

  const others = summaries.length - 1;
  return (
    <div data-testid="multirun-view" className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1" viewportClassName="px-6 py-5">
        <header className="mx-auto flex max-w-5xl flex-col gap-2">
          <h2 className="axes-ui text-xl font-medium tracking-[-0.24px]">{group.titulo}</h2>
          <p
            ref={brief}
            data-testid="multirun-brief"
            className={`text-base whitespace-pre-wrap break-words text-secondary-foreground ${
              briefOpen ? "" : "line-clamp-4"
            }`}
          >
            {group.encargo}
          </p>
          {(briefLong || briefOpen) && (
            <div>
              <Button
                variant="ghost"
                data-testid="multirun-brief-toggle"
                aria-expanded={briefOpen}
                onClick={() => setBriefOpen(!briefOpen)}
              >
                {briefOpen ? "Ver menos" : "Ver todo"}
              </Button>
            </div>
          )}
          <p data-testid="multirun-isolation" className="text-sm text-muted-foreground">
            {group.aislado ? "Cada agente en su worktree" : "Carpeta compartida"}
          </p>
        </header>
        <section
          aria-label="Carriles"
          className="mx-auto mt-5 grid max-w-5xl grid-cols-[repeat(auto-fill,minmax(max(320px,calc(50%_-_6px)),1fr))] gap-3"
        >
          {summaries.map((summary) => (
            <LaneCard
              key={summary.conversation}
              summary={summary}
              onOpen={() => onOpen(summary.conversation)}
              onKeep={() => setKeeping(summary)}
            />
          ))}
        </section>
        <footer className="mx-auto mt-5 flex max-w-5xl justify-end gap-2">
          <Button
            variant="secondary"
            data-testid="multirun-fuse"
            disabled={!groupSettled(summaries)}
            onClick={() => setFusing(true)}
          >
            Fusionar…
          </Button>
          <Button variant="ghost" data-testid="multirun-discard" onClick={() => setDiscarding(true)}>
            Descartar todos
          </Button>
        </footer>
      </ScrollArea>

      {fusing && (
        <Dialog
          testId="fuse-multirun-dialog"
          title="Fusionar multi-run"
          description="Se abre una conversación nueva en la carpeta del proyecto. Recibe lo que respondió cada agente y, si trabajaron en worktrees, puede leerlos."
          onClose={() => setFusing(false)}
          footer={
            <>
              <Button size="md" data-autofocus="" data-testid="fuse-cancel" onClick={() => setFusing(false)}>
                Cancelar
              </Button>
              <Button
                size="md"
                variant="primary"
                data-testid="multirun-fuse-run"
                onClick={async () => {
                  setFusing(false);
                  if (onFuse) {
                    await onFuse(fuseAgent, fuseModel);
                  }
                }}
              >
                Fusionar
              </Button>
            </>
          }
        >
          <div className="flex items-center gap-1 rounded-xl border border-card-border px-2 py-1">
            <Select
              label="Agente"
              testId="multirun-fuse-agent"
              options={agentOptions}
              value={fuseAgent}
              onChange={(agente) => {
                setFuseAgent(agente);
                setFuseModel(null);
              }}
            />
            <Select
              label="Modelo"
              testId="multirun-fuse-model"
              options={modelOptions}
              value={fuseModel ?? ""}
              onChange={(value) => setFuseModel(value === "" ? null : value)}
            />
          </div>
        </Dialog>
      )}

      {keeping && (
        <Dialog
          testId="keep-lane-dialog"
          title={`¿Conservar ${laneName(keeping)}?`}
          description={
            others === 1
              ? "Se archiva el otro carril. Su worktree no se borra."
              : `Se archivan los otros ${others} carriles. Sus worktrees no se borran.`
          }
          onClose={() => setKeeping(null)}
          footer={
            <>
              <Button size="md" data-autofocus="" data-testid="keep-cancel" onClick={() => setKeeping(null)}>
                Cancelar
              </Button>
              <Button
                size="md"
                variant="primary"
                data-testid="keep-confirm"
                onClick={() => {
                  const conversation = keeping.conversation;
                  setKeeping(null);
                  onKeep(conversation);
                }}
              >
                Conservar este
              </Button>
            </>
          }
        />
      )}

      {discarding && (
        <Dialog
          testId="discard-multirun-dialog"
          title="¿Descartar todos los carriles?"
          description={`Se archivan los ${summaries.length} carriles. Sus worktrees no se borran.`}
          onClose={() => setDiscarding(false)}
          footer={
            <>
              <Button size="md" data-autofocus="" data-testid="discard-cancel" onClick={() => setDiscarding(false)}>
                Cancelar
              </Button>
              <Button
                size="md"
                variant="primary"
                data-testid="discard-confirm"
                onClick={() => {
                  setDiscarding(false);
                  onDiscard();
                }}
              >
                Descartar todos
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
