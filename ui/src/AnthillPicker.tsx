// El equipo de un hormiguero (AH-10): quién coordina, qué modelos pueden usar sus workers y, con el
// interruptor, el narrador del resumen (AH-20). Solo pinta: lo que se marca se calcula en `anthill.ts`
// y quién trabaja lo decide el núcleo.
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { EquipoAnthill } from "./generated/EquipoAnthill";
import type { ModeloWorker } from "./generated/ModeloWorker";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { makeDefault, modelKey, pickModel, toggleNarrador } from "./anthill";
import { modelChoices, modelLabel } from "./roles";
import { Group, Row } from "./Settings";
import { ProviderBadge } from "./Team";
import { Button } from "./ui/Button";
import { Select, type SelectOption } from "./ui/Select";
import { Switch } from "./ui/Switch";

/** Las casillas nativas, en el acento: no hay casilla en los componentes base. */
const checkbox = "size-3.5 shrink-0 accent-(--primary)";

/** La CLI con su modelo predeterminado: un modelo de worker sin modelo. */
function cliDefault(agente: string): ModeloWorker {
  return { agente, modelo: null, esfuerzo: null };
}

/** Una casilla de modelo de worker, con su etiqueta o su acción de por defecto. */
function ModelRow({
  model,
  label,
  checked,
  isDefault,
  onToggle,
  onDefault,
}: {
  model: ModeloWorker;
  label: string;
  checked: boolean;
  isDefault: boolean;
  onToggle: () => void;
  onDefault: () => void;
}) {
  return (
    <li className="flex min-h-7 items-center gap-2 py-0.5">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          data-testid="anthill-model"
          data-key={modelKey(model)}
          data-checked={checked}
          checked={checked}
          onChange={onToggle}
          className={checkbox}
        />
        <span className="truncate">{label}</span>
      </label>
      {/* Un solo botón, también cuando ya es el de por defecto: si se cambiara por un texto, el foco del
          botón recién pulsado caería al body y Escape dejaría de cerrar el panel. */}
      {checked && (
        <Button
          variant="ghost"
          data-testid={isDefault ? "anthill-default" : "anthill-make-default"}
          aria-pressed={isDefault}
          aria-disabled={isDefault || undefined}
          onClick={isDefault ? undefined : onDefault}
          className={`h-6! px-2! text-sm! ${isDefault ? "enabled:hover:bg-transparent! enabled:hover:text-secondary-foreground!" : ""}`}
        >
          {isDefault ? "Por defecto" : "Usar por defecto"}
        </Button>
      )}
    </li>
  );
}

/** Los modelos de worker de esta conversación, agrupados por CLI. */
export function AnthillPicker({
  conversation,
  providers,
  value,
  onChange,
}: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  value: EquipoAnthill;
  onChange: (value: EquipoAnthill) => void;
}) {
  const coordinador = conversation.conversacion;
  const provider = providers.find((candidate) => candidate.id === coordinador.agente);
  const first = value.modelos[0];
  const available = providers.filter((candidate) => candidate.estado !== "sin_instalar");
  // Marcar o desmarcar un modelo pasa por `pickModel`, que apaga al narrador si pierde el suyo.
  const pick = (model: ModeloWorker) => onChange(pickModel(value, model));
  const asDefault = (model: ModeloWorker) =>
    onChange({ modelos: makeDefault(value.modelos, model), narrador: value.narrador });
  return (
    <section data-testid="anthill-picker" aria-label="Anthill" className="mt-3 border-t border-border pt-2">
      <h4 className="text-sm text-secondary-foreground">Coordinador</h4>
      <p data-testid="anthill-coordinator" className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <ProviderBadge provider={provider} agent={coordinador.agente} />
        <span>{provider?.nombre ?? coordinador.agente}</span>
        <span className="text-secondary-foreground">
          {coordinador.modelo === null ? "Predeterminado" : modelLabel(provider, coordinador.modelo)}
        </span>
        <span className="text-muted-foreground">Lo eliges en el selector de modelo</span>
      </p>
      <h4 className="mt-2 text-sm text-secondary-foreground">Workers</h4>
      {value.modelos.length === 0 && (
        <p data-testid="anthill-empty" className="py-1 text-sm text-muted-foreground">
          Marca al menos un modelo para los workers
        </p>
      )}
      {available.map((candidate) => {
        const chosen = value.modelos.flatMap((model) =>
          model.agente === candidate.id && model.modelo !== null ? [model.modelo] : [],
        );
        const models = modelChoices(candidate, chosen);
        const fallback = cliDefault(candidate.id);
        return (
          <fieldset
            key={candidate.id}
            className="mt-2 rounded-xl border border-border p-2.5"
            data-provider={candidate.id}
          >
            <legend className="flex items-center gap-2 px-1 text-sm text-secondary-foreground">
              <ProviderBadge provider={candidate} agent={candidate.id} />
              {candidate.nombre}
            </legend>
            <ul>
              <ModelRow
                model={fallback}
                label="Predeterminado de la CLI"
                checked={value.modelos.some((model) => modelKey(model) === modelKey(fallback))}
                isDefault={first !== undefined && modelKey(first) === modelKey(fallback)}
                onToggle={() => pick(fallback)}
                onDefault={() => asDefault(fallback)}
              />
              {models.map((model) => {
                const worker: ModeloWorker = { agente: candidate.id, modelo: model.id, esfuerzo: null };
                return (
                  <ModelRow
                    key={worker.modelo}
                    model={worker}
                    label={model.nombre}
                    checked={value.modelos.some((candidateModel) => modelKey(candidateModel) === modelKey(worker))}
                    isDefault={first !== undefined && modelKey(first) === modelKey(worker)}
                    onToggle={() => pick(worker)}
                    onDefault={() => asDefault(worker)}
                  />
                );
              })}
            </ul>
            {models.length === 0 && (
              <p className="pt-1 text-sm text-muted-foreground">{candidate.nombre} no da su lista de modelos.</p>
            )}
          </fieldset>
        );
      })}
      <Group title="Resumen del enjambre">
        <Row
          label="Resumen del enjambre"
          description={
            value.modelos.length === 0
              ? "Marca al menos un modelo para los workers"
              : "Un narrador mantiene la pestaña Resumen con cómo va el enjambre"
          }
          control={
            <Switch
              data-testid="anthill-narrator-switch"
              label="Resumen del enjambre"
              checked={value.narrador !== null}
              disabled={value.modelos.length === 0}
              onChange={() => onChange(toggleNarrador(value))}
            />
          }
        />
        {value.narrador !== null && (
          <Row
            label="Modelo del narrador"
            description="Gasta un turno por cada mensaje del tablero; se elige al crear el enjambre"
            control={
              <Select
                label="Modelo del narrador"
                testId="anthill-narrator-model"
                value={modelKey(value.narrador)}
                options={value.modelos.map(
                  (model): SelectOption<string> => ({ value: modelKey(model), label: modelKey(model) }),
                )}
                onChange={(elegido) =>
                  onChange({
                    modelos: value.modelos,
                    narrador: value.modelos.find((model) => modelKey(model) === elegido) ?? value.narrador,
                  })
                }
              />
            }
          />
        )}
      </Group>
    </section>
  );
}
