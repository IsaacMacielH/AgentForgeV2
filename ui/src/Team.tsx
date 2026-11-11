import { useState } from "react";
import type { Equipo } from "./generated/Equipo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { IconChevron } from "./icons";
import { modelChoices, modelsSummary, setRoleModels, type TeamRow, toggleModel, toggleRole } from "./roles";
import { Button } from "./ui/Button";
import { TextInput } from "./ui/Field";
import { Switch } from "./ui/Switch";

/** Las casillas nativas, en el acento: no hay casilla en los componentes base. */
const checkbox = "size-3.5 shrink-0 accent-(--primary)";

/** Con más modelos que estos, la lista se puede filtrar. */
const SEARCH_FROM = 8;

export function ProviderBadge({ provider, agent }: { provider: ProviderInfo | undefined; agent: string }) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: provider?.color ?? "var(--secondary)" }}
      className="flex size-4 shrink-0 items-center justify-center rounded-sm text-xs font-medium text-primary-foreground"
    >
      {provider?.letra ?? agent.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Los modelos que puede usar un rol aquí. */
function RoleModels({
  row,
  onChange,
}: {
  row: TeamRow;
  onChange: (models: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const choices = modelChoices(row.provider, row.models);
  const shown = choices.filter((model) =>
    `${model.nombre} ${model.id}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const any = row.models.length === 0;
  // En el orden de la lista: sin pedir modelo, el worker usa el primero.
  const ordered = (models: string[]) =>
    choices.map((model) => model.id).filter((id) => models.includes(id));
  const restrict = () => {
    const defaults = row.rol.modelos.length > 0 ? row.rol.modelos : choices.slice(0, 1).map((model) => model.id);
    onChange(ordered(defaults));
  };
  return (
    <fieldset data-testid="team-models" className="mt-1 mb-2 ml-6 rounded-xl border border-border p-2.5">
      <legend className="sr-only">Modelos de {row.rol.nombre}</legend>
      <label className="flex cursor-pointer items-start gap-2">
        <input
          type="checkbox"
          data-testid="team-model-any"
          checked={any}
          disabled={choices.length === 0}
          onChange={() => (any ? restrict() : onChange([]))}
          className={`mt-0.5 ${checkbox}`}
        />
        <span>
          Cualquier modelo
          <span className="block text-sm text-muted-foreground">Lo elige el orquestador, también los caros.</span>
        </span>
      </label>
      {choices.length > SEARCH_FROM && (
        <TextInput
          type="search"
          aria-label={`Buscar modelos de ${row.rol.nombre}`}
          placeholder="Buscar modelo"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mt-2"
        />
      )}
      <div className="mt-1 max-h-44 overflow-y-auto">
        {shown.map((model) => (
          <label key={model.id} className="flex cursor-pointer items-center gap-2 py-0.5">
            <input
              type="checkbox"
              data-testid="team-model"
              data-model={model.id}
              checked={row.models.includes(model.id)}
              onChange={() => onChange(ordered(toggleModel(row.models, model.id)))}
              className={checkbox}
            />
            <span className="truncate">{model.nombre}</span>
          </label>
        ))}
        {choices.length === 0 && (
          <p className="text-sm text-muted-foreground">{row.provider?.nombre ?? row.rol.agente} no da su lista de modelos.</p>
        )}
      </div>
      {!any && (
        <p className="mt-1 text-sm text-muted-foreground">Si el orquestador no elige, usa el primero marcado.</p>
      )}
    </fieldset>
  );
}

/** El equipo de un orquestador: qué roles trabajan y con qué modelos. */
export function TeamPicker({
  rows,
  team,
  onChange,
  onEditRoles,
}: {
  rows: TeamRow[];
  team: Equipo;
  onChange: (team: Equipo) => void;
  onEditRoles: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <section data-testid="team" aria-labelledby="team-title" className="mt-3 border-t border-border pt-2">
      <div className="flex items-center justify-between gap-2">
        <h4 id="team-title" className="text-sm text-secondary-foreground">
          Equipo
        </h4>
        <Button variant="ghost" data-testid="edit-roles" onClick={onEditRoles} className="-mr-2.5 h-6! text-sm!">
          Editar roles
        </Button>
      </div>
      <ul className="mt-1">
        {rows.map((row) => {
          const open = expanded === row.rol.id;
          return (
            <li key={row.rol.id} data-testid="team-role" data-role={row.rol.id} data-active={row.active}>
              <div className="flex min-h-8 items-center gap-2 py-1">
                <Switch
                  data-testid="team-role-toggle"
                  label={`${row.rol.nombre} trabaja aquí`}
                  checked={row.active && !row.missing}
                  disabled={row.missing}
                  onChange={() => onChange(toggleRole(team, rows, row.rol.id))}
                />
                <ProviderBadge provider={row.provider} agent={row.rol.agente} />
                <span
                  className={`min-w-0 flex-1 truncate ${row.active && !row.missing ? "" : "text-muted-foreground"}`}
                  title={row.rol.descripcion || row.rol.nombre}
                >
                  {row.rol.nombre}
                </span>
                <button
                  type="button"
                  data-testid="team-role-models"
                  aria-expanded={open}
                  aria-label={`Modelos de ${row.rol.nombre}: ${modelsSummary(row.provider, row.models)}`}
                  disabled={row.missing}
                  onClick={() => setExpanded(open ? null : row.rol.id)}
                  className="flex h-6 max-w-[55%] cursor-default items-center gap-1 rounded-full px-2 text-sm text-secondary-foreground enabled:hover:bg-secondary enabled:hover:text-foreground aria-expanded:bg-secondary aria-expanded:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="truncate">{modelsSummary(row.provider, row.models)}</span>
                  <IconChevron className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
                </button>
              </div>
              {row.missing && (
                <p className="pb-1 pl-6 text-sm text-muted-foreground">
                  {row.provider?.nombre ?? row.rol.agente} no está instalado: no trabajará.
                </p>
              )}
              {open && !row.missing && (
                <RoleModels row={row} onChange={(models) => onChange(setRoleModels(team, row.rol, models))} />
              )}
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && (
        <p className="py-1 text-sm text-secondary-foreground">No hay roles: crea uno en Editar roles.</p>
      )}
      <p className="mt-2 text-sm text-muted-foreground">Las conversaciones nuevas de este proyecto empiezan con este equipo.</p>
    </section>
  );
}
