// El lanzador de multi-runs (fase OC-30): el mismo encargo a varios agentes, cada uno con su modelo, y si se
// aísla cada uno en su worktree. Lo que se puede lanzar lo dice `launchProblem`; el núcleo vuelve a
// comprobarlo con `start_multi_run`.
import { type JSX, useId, useRef, useState } from "react";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { IconClose, IconPlus } from "./icons";
import { initialLanes, launchProblem, MAX_LANES, MIN_LANES, toRequest, type LaneDraft } from "./multirun";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";

const area =
  "block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border";

/** El valor del `Select` de modelo para «El predeterminado». */
const DEFAULT_VALUE = "";

/** La CLI de una fila nueva: la primera que se puede usar y aún no está; si están todas, la primera. */
function nextAgent(providers: readonly ProviderInfo[], lanes: readonly LaneDraft[], current: string): string {
  const usable = providers.filter((p) => p.estado !== "sin_instalar" && p.estado !== "sin_sesion");
  return (usable.find((p) => !lanes.some((lane) => lane.agente === p.id)) ?? usable[0])?.id ?? current;
}

export function MultiRunDialog(props: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  /** Lo que haya escrito en el compositor, para empezar. */
  initialText: string;
  onLaunched: (grupo: GrupoParalelo) => void;
  onClose: () => void;
}): JSX.Element {
  const { conversation, providers, initialText, onLaunched, onClose } = props;
  const conversacion = conversation.conversacion;
  const id = useId();
  const nextKey = useRef(MIN_LANES);
  const [text, setText] = useState(initialText);
  const [lanes, setLanes] = useState<LaneDraft[]>(() => initialLanes(providers, conversacion.agente));
  const canIsolate = conversacion.raices.every((raiz) => raiz.es_git);
  const [isolate, setIsolate] = useState(canIsolate);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const problem = launchProblem(text, lanes, providers);
  const aislar = isolate && canIsolate;

  const change = (key: string, patch: Partial<LaneDraft>) => {
    setLanes((all) => all.map((lane) => (lane.key === key ? { ...lane, ...patch } : lane)));
    setError(null);
  };

  const add = () => {
    setLanes((all) => [
      ...all,
      { key: String(nextKey.current++), agente: nextAgent(providers, all, conversacion.agente), modelo: null },
    ]);
    setError(null);
  };

  const remove = (key: string) => {
    setLanes((all) => all.filter((lane) => lane.key !== key));
    setError(null);
  };

  const launch = async () => {
    if (problem !== null || launching) return;
    setLaunching(true);
    const result = await send({
      type: "start_multi_run",
      conversation: conversacion.id,
      text,
      carriles: toRequest(lanes),
      aislar,
    });
    setLaunching(false);
    if (result.type === "multi_run") onLaunched(result.grupo);
    else setError(result.type === "error" ? result.message : "El núcleo no devolvió el grupo.");
  };

  const agentOptions = providers.map((provider) => ({ value: provider.id, label: provider.nombre }));

  return (
    <Dialog
      testId="multirun-dialog"
      title="Ejecutar en varios agentes"
      width={640}
      onClose={onClose}
      footer={
        <>
          {problem !== null && (
            <p data-testid="multirun-problem" className="mr-auto self-center text-sm text-muted-foreground">
              {problem}
            </p>
          )}
          <Button size="md" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="md"
            variant="primary"
            data-testid="multirun-launch"
            disabled={problem !== null || launching}
            onClick={() => void launch()}
          >
            Lanzar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Encargo">
          <textarea
            data-testid="multirun-text"
            data-autofocus=""
            rows={5}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            className={area}
          />
        </Field>
        <div className="flex flex-col gap-1">
          <p className="text-base text-foreground">Agentes</p>
          <ul className="flex flex-col gap-1">
            {lanes.map((lane, index) => {
              const provider = providers.find((known) => known.id === lane.agente);
              const modelOptions = [
                { value: DEFAULT_VALUE, label: "El predeterminado" },
                ...(provider?.modelos ?? []).map((model) => ({ value: model.id, label: model.nombre })),
              ];
              // Una CLI que ya no está en la lista sale con su nombre para que se vea qué se eligió.
              const options = provider
                ? agentOptions
                : [...agentOptions, { value: lane.agente, label: lane.agente }];
              return (
                <li
                  key={lane.key}
                  data-testid="multirun-lane"
                  className="flex items-center gap-1 rounded-xl border border-card-border px-2 py-1"
                >
                  <Select
                    label={`Agente ${index + 1}`}
                    testId={`multirun-agent-${index}`}
                    options={options}
                    value={lane.agente}
                    // Al cambiar de CLI, el modelo vuelve al predeterminado: el de antes es de otra.
                    onChange={(agente) => change(lane.key, { agente, modelo: null })}
                  />
                  <Select
                    label={`Modelo del agente ${index + 1}`}
                    testId={`multirun-model-${index}`}
                    options={modelOptions}
                    value={lane.modelo ?? DEFAULT_VALUE}
                    onChange={(value) => change(lane.key, { modelo: value === DEFAULT_VALUE ? null : value })}
                  />
                  {lanes.length > MIN_LANES && (
                    <IconButton
                      label="Quitar"
                      data-testid={`multirun-remove-${index}`}
                      className="ml-auto"
                      onClick={() => remove(lane.key)}
                    >
                      <IconClose />
                    </IconButton>
                  )}
                </li>
              );
            })}
          </ul>
          <div>
            <Button variant="ghost" data-testid="multirun-add" disabled={lanes.length >= MAX_LANES} onClick={add}>
              <IconPlus />
              Añadir agente
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <span id={`${id}-isolate`} className="text-base text-foreground">
              Aislar cada agente en su worktree
            </span>
            <Switch
              data-testid="multirun-isolate"
              aria-labelledby={`${id}-isolate`}
              checked={aislar}
              disabled={!canIsolate}
              onChange={(checked) => {
                setIsolate(checked);
                setError(null);
              }}
            />
          </div>
          {!canIsolate && <p className="text-sm text-muted-foreground">Necesita Git en todas las carpetas.</p>}
          <p data-testid="multirun-isolate-hint" className="text-sm text-secondary-foreground">
            {aislar
              ? "Cada agente trabaja en una copia propia del repositorio, sin los cambios que tengas sin confirmar."
              : "Los agentes comparten carpeta: trabajarán uno tras otro."}
          </p>
        </div>
        <p data-testid="multirun-cost" className="text-sm text-muted-foreground">
          Se gasta lo de cada agente por separado.
        </p>
        {error && (
          <p role="alert" data-testid="multirun-error" className="text-sm text-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
