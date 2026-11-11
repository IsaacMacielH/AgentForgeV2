import { useEffect, useState } from "react";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";
import { MODES, modeLabel } from "./permissions";
import { blankRole, modelChoices, modelsSummary, toggleModel } from "./roles";
import { ProviderBadge } from "./Team";

const field = "w-full rounded-lg border border-card-border bg-card px-2 py-1.5 text-base";
const button = "rounded-lg border border-card-border px-3 py-1.5 text-base font-medium hover:bg-secondary disabled:opacity-50";

/** Crea o cambia un rol, en el sitio y sin modal. */
function RoleEditor({
  initial,
  providers,
  disabled,
  save,
  onDone,
}: {
  initial: Rol;
  providers: ProviderInfo[];
  disabled: boolean;
  save: (command: Command) => Promise<CommandResult>;
  onDone: () => void;
}) {
  const [rol, setRol] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const provider = providers.find((candidate) => candidate.id === rol.agente);
  const choices = modelChoices(provider, rol.modelos);
  const any = rol.modelos.length === 0;
  const ordered = (models: string[]) => choices.map((model) => model.id).filter((id) => models.includes(id));
  const submit = async () => {
    const result = await save({ type: "save_role", rol });
    if (result.type === "error") setError(result.message);
    else onDone();
  };
  return (
    <form
      data-testid="role-editor"
      className="mt-2 space-y-3 rounded-xl border border-card-border bg-card p-3 text-base"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="block">
        <span className="text-sm text-secondary-foreground">Nombre</span>
        <input
          data-testid="role-name"
          required
          value={rol.nombre}
          placeholder="Frontend"
          onChange={(event) => setRol({ ...rol, nombre: event.target.value })}
          className={field}
        />
      </label>
      <label className="block">
        <span className="text-sm text-secondary-foreground">Cuándo usarlo · lo lee el orquestador para elegir</span>
        <input
          data-testid="role-description"
          value={rol.descripcion}
          placeholder="React, Tailwind y accesibilidad"
          onChange={(event) => setRol({ ...rol, descripcion: event.target.value })}
          className={field}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="min-w-40 flex-1">
          <span className="text-sm text-secondary-foreground">CLI</span>
          <select
            data-testid="role-agent"
            value={rol.agente}
            // Otra CLI tiene otros modelos: los elegidos no le valen.
            onChange={(event) => setRol({ ...rol, agente: event.target.value, modelos: [] })}
            className={field}
          >
            {providers.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.nombre}
                {candidate.estado === "sin_instalar" ? " (no instalada)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-40 flex-1">
          <span className="text-sm text-secondary-foreground">Permisos · nunca más que la conversación</span>
          <select
            data-testid="role-permissions"
            value={rol.permisos ?? ""}
            onChange={(event) =>
              setRol({ ...rol, permisos: event.target.value === "" ? null : (event.target.value as ModoPermisos) })
            }
            className={field}
          >
            <option value="">Como la conversación</option>
            {MODES.filter((mode) => mode.value !== "acceso_total").map((mode) => (
              <option key={mode.value} value={mode.value}>
                Como mucho {mode.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="text-sm text-secondary-foreground">Modelos por defecto · cada proyecto puede cambiarlos</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <label
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 ${any ? "border-card-border bg-muted" : "border-border"}`}
          >
            <input
              type="checkbox"
              data-testid="role-model-any"
              checked={any}
              disabled={choices.length === 0}
              onChange={() =>
                setRol({ ...rol, modelos: any ? choices.slice(0, 1).map((model) => model.id) : [] })
              }
            />
            Cualquier modelo
          </label>
          {choices.map((model) => {
            const on = rol.modelos.includes(model.id);
            return (
              <label
                key={model.id}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 ${on ? "border-card-border bg-muted" : "border-border"}`}
              >
                <input
                  type="checkbox"
                  data-testid="role-model"
                  data-model={model.id}
                  checked={on}
                  onChange={() => setRol({ ...rol, modelos: ordered(toggleModel(rol.modelos, model.id)) })}
                />
                {model.nombre}
              </label>
            );
          })}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {any
            ? "El orquestador puede elegir cualquiera, también los más caros."
            : "Si el orquestador no elige, usa el primero."}
        </p>
      </fieldset>
      <label className="block">
        <span className="text-sm text-secondary-foreground">Instrucciones · van delante de cada encargo de este rol</span>
        <textarea
          data-testid="role-instructions"
          rows={4}
          value={rol.instrucciones}
          placeholder="Eres especialista en front. Usa los tokens de docs/design/README.md…"
          onChange={(event) => setRol({ ...rol, instrucciones: event.target.value })}
          className={`${field} resize-y`}
        />
      </label>
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" data-testid="role-cancel" onClick={onDone} className={button}>
          Cancelar
        </button>
        <button
          type="submit"
          data-testid="role-save"
          disabled={disabled || rol.nombre.trim() === ""}
          className={`${button} bg-muted`}
        >
          Guardar
        </button>
      </div>
    </form>
  );
}

/** Ajustes → Roles: los roles de worker y lo que se le dice a todo orquestador. */
export function RolesSettings({
  roles,
  orchestratorInstructions,
  providers,
  disabled,
  save,
}: {
  roles: Rol[];
  orchestratorInstructions: string;
  providers: ProviderInfo[];
  disabled: boolean;
  save: (command: Command) => Promise<CommandResult>;
}) {
  /** El rol que se edita: su id, o «nuevo». */
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState(orchestratorInstructions);
  useEffect(() => setNote(orchestratorInstructions), [orchestratorInstructions]);
  const firstAgent = providers.find((provider) => provider.estado !== "sin_instalar")?.id ?? providers[0]?.id ?? "claude";
  return (
    <section id="settings-roles" data-testid="roles-settings" aria-labelledby="roles-title">
      <h3 id="roles-title" className="mt-8 text-lg font-medium">
        Roles
      </h3>
      <p className="mt-1 text-base text-secondary-foreground">
        A quién puede encargar trabajo un orquestador. Elige a quién llamar según «Cuándo usarlo». Cada
        proyecto enciende los que quiera y limita sus modelos desde Orquestar → Equipo.
      </p>

      <div className="mt-3 rounded-xl border border-border">
        <div className="border-b border-border px-3 py-2">
          <label htmlFor="orchestrator-instructions" className="flex items-center gap-2 text-base font-medium">
            <span aria-hidden className="text-secondary-foreground">
              ◆
            </span>
            Orquestador
            <span className="font-normal text-muted-foreground">· lo que se le dice a todo orquestador</span>
          </label>
          <textarea
            id="orchestrator-instructions"
            data-testid="orchestrator-instructions"
            rows={2}
            value={note}
            placeholder="Planifica y reparte; no escribas código tú mismo. Usa QA al final."
            onChange={(event) => setNote(event.target.value)}
            className={`${field} mt-1 resize-y`}
          />
          {note.trim() !== orchestratorInstructions && (
            <div className="mt-1 flex justify-end gap-2">
              <button type="button" onClick={() => setNote(orchestratorInstructions)} className={button}>
                Descartar
              </button>
              <button
                type="button"
                data-testid="orchestrator-save"
                disabled={disabled}
                onClick={() => void save({ type: "set_orchestrator_instructions", instrucciones: note })}
                className={`${button} bg-muted`}
              >
                Guardar
              </button>
            </div>
          )}
        </div>
        <ul data-testid="roles">
          {roles.map((rol) => {
            const provider = providers.find((candidate) => candidate.id === rol.agente);
            return (
              <li
                key={rol.id}
                data-testid="role-row"
                data-role={rol.id}
                className="border-b border-border px-3 py-2 last:border-b-0"
              >
                <div className="flex items-center gap-2 text-base">
                  <ProviderBadge provider={provider} agent={rol.agente} />
                  <span className="min-w-0 truncate font-medium">{rol.nombre}</span>
                  <span className="min-w-0 flex-1 truncate text-secondary-foreground" data-testid="role-models">
                    {modelsSummary(provider, rol.modelos)}
                    {rol.permisos && ` · ${modeLabel(rol.permisos)}`}
                  </span>
                  <button
                    type="button"
                    data-testid="role-edit"
                    disabled={disabled}
                    onClick={() => setEditing(editing === rol.id ? null : rol.id)}
                    className="shrink-0 text-secondary-foreground underline hover:text-foreground disabled:opacity-50"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    data-testid="role-remove"
                    aria-label={`Borrar el rol ${rol.nombre}`}
                    title={`Borrar el rol ${rol.nombre}`}
                    disabled={disabled}
                    onClick={() => void save({ type: "remove_role", rol: rol.id })}
                    className="shrink-0 px-1 text-secondary-foreground hover:text-error disabled:opacity-50"
                  >
                    ×
                  </button>
                </div>
                {rol.descripcion && <p className="pl-6 text-sm text-muted-foreground">{rol.descripcion}</p>}
                {editing === rol.id && (
                  <RoleEditor
                    initial={rol}
                    providers={providers}
                    disabled={disabled}
                    save={save}
                    onDone={() => setEditing(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {roles.length === 0 && (
          <p className="px-3 py-2 text-base text-secondary-foreground">Sin roles, ningún orquestador puede delegar.</p>
        )}
      </div>
      {editing === "nuevo" ? (
        <RoleEditor
          initial={blankRole(firstAgent)}
          providers={providers}
          disabled={disabled}
          save={save}
          onDone={() => setEditing(null)}
        />
      ) : (
        <button
          type="button"
          data-testid="role-new"
          disabled={disabled}
          onClick={() => setEditing("nuevo")}
          className={`${button} mt-2`}
        >
          + Nuevo rol
        </button>
      )}
    </section>
  );
}
