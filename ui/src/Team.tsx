import { useState } from "react";
import type { Equipo } from "./generated/Equipo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { modelChoices, modelsSummary, setRoleModels, type TeamRow, toggleModel, toggleRole } from "./roles";

/** Con más modelos que estos, la lista se puede filtrar. */
const SEARCH_FROM = 8;

export function ProviderBadge({ provider, agent }: { provider: ProviderInfo | undefined; agent: string }) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: provider?.color ?? "#3A3E43" }}
      className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[10px] font-medium text-white"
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
    <fieldset data-testid="team-models" className="mt-1 mb-2 ml-6 rounded-control border border-line p-2">
      <legend className="sr-only">Modelos de {row.rol.nombre}</legend>
      <label className="flex cursor-pointer items-start gap-2">
        <input
          type="checkbox"
          data-testid="team-model-any"
          checked={any}
          disabled={choices.length === 0}
          onChange={() => (any ? restrict() : onChange([]))}
          className="mt-0.5"
        />
        <span>
          Cualquier modelo
          <span className="block text-[12px] text-ink-faint">Lo elige el orquestador, también los caros.</span>
        </span>
      </label>
      {choices.length > SEARCH_FROM && (
        <input
          type="search"
          aria-label={`Buscar modelos de ${row.rol.nombre}`}
          placeholder="Buscar modelo"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mt-2 w-full rounded-control border border-line bg-canvas px-2 py-1 text-[12px]"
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
            />
            <span className="truncate">{model.nombre}</span>
          </label>
        ))}
        {choices.length === 0 && (
          <p className="text-[12px] text-ink-faint">{row.provider?.nombre ?? row.rol.agente} no da su lista de modelos.</p>
        )}
      </div>
      {!any && (
        <p className="mt-1 text-[12px] text-ink-faint">Si el orquestador no elige, usa el primero marcado.</p>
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
    <section data-testid="team" aria-labelledby="team-title" className="mt-3 border-t border-line pt-2">
      <div className="flex items-center justify-between gap-2">
        <h4 id="team-title" className="text-[12px] text-ink-soft">
          Equipo
        </h4>
        <button
          type="button"
          data-testid="edit-roles"
          onClick={onEditRoles}
          className="text-[12px] text-ink-soft underline hover:text-ink"
        >
          Editar roles
        </button>
      </div>
      <ul className="mt-1">
        {rows.map((row) => {
          const open = expanded === row.rol.id;
          return (
            <li key={row.rol.id} data-testid="team-role" data-role={row.rol.id} data-active={row.active}>
              <div className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  data-testid="team-role-toggle"
                  aria-label={`${row.rol.nombre} trabaja aquí`}
                  checked={row.active && !row.missing}
                  disabled={row.missing}
                  onChange={() => onChange(toggleRole(team, rows, row.rol.id))}
                />
                <ProviderBadge provider={row.provider} agent={row.rol.agente} />
                <span
                  className={`min-w-0 flex-1 truncate ${row.active && !row.missing ? "" : "text-ink-faint"}`}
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
                  className="flex max-w-[55%] items-center gap-1 rounded-control px-1 text-[12px] text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-50"
                >
                  <span className="truncate">{modelsSummary(row.provider, row.models)}</span>
                  <span aria-hidden>{open ? "▾" : "▸"}</span>
                </button>
              </div>
              {row.missing && (
                <p className="pb-1 pl-6 text-[12px] text-ink-faint">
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
        <p className="py-1 text-[12px] text-ink-soft">No hay roles: crea uno en Editar roles.</p>
      )}
      <p className="mt-2 text-[12px] text-ink-faint">Las conversaciones nuevas de este proyecto empiezan con este equipo.</p>
    </section>
  );
}
