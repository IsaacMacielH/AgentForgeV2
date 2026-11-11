import { useEffect, useState } from "react";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";
import { MODES, modeLabel } from "./permissions";
import { blankRole, modelChoices, modelsSummary, toggleModel } from "./roles";
import { IconClose, IconEdit, IconPlus } from "./icons";
import { ProviderBadge } from "./Team";
import { Button } from "./ui/Button";
import { inputClass } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Select } from "./ui/Select";

/** Un campo de una línea, en píldora como los de la referencia. */
const field = `${inputClass} mt-1`;
/** Un campo de varias líneas: el mismo pozo, con radio 12 (~estimado: la referencia no tiene áreas de texto). */
const area =
  "mt-1 block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border";
const caption = "text-compact text-muted-foreground";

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
      className="mt-2 space-y-3 rounded-xl border border-card-border bg-background p-4 text-base"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="block">
        <span className={caption}>Nombre</span>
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
        <span className={caption}>Cuándo usarlo · lo lee el orquestador para elegir</span>
        <input
          data-testid="role-description"
          value={rol.descripcion}
          placeholder="React, Tailwind y accesibilidad"
          onChange={(event) => setRol({ ...rol, descripcion: event.target.value })}
          className={field}
        />
      </label>
      <div className="flex flex-wrap gap-4">
        <div className="min-w-40">
          <p className={caption}>CLI</p>
          <div className="-ml-2.5">
            <Select
              label="CLI"
              testId="role-agent"
              value={rol.agente}
              // Otra CLI tiene otros modelos: los elegidos no le valen.
              onChange={(agente) => setRol({ ...rol, agente, modelos: [] })}
              options={providers.map((candidate) => ({
                value: candidate.id,
                label: `${candidate.nombre}${candidate.estado === "sin_instalar" ? " (no instalada)" : ""}`,
              }))}
            />
          </div>
        </div>
        <div className="min-w-40">
          <p className={caption}>Permisos · nunca más que la conversación</p>
          <div className="-ml-2.5">
            <Select<ModoPermisos | "conversacion">
              label="Permisos"
              testId="role-permissions"
              value={rol.permisos ?? "conversacion"}
              onChange={(value) => setRol({ ...rol, permisos: value === "conversacion" ? null : value })}
              options={[
                { value: "conversacion", label: "Como la conversación" },
                ...MODES.filter((mode) => mode.value !== "acceso_total").map((mode) => ({
                  value: mode.value,
                  label: `Como mucho ${mode.label}`,
                })),
              ]}
            />
          </div>
        </div>
      </div>
      <fieldset>
        <legend className={caption}>Modelos por defecto · cada proyecto puede cambiarlos</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <label
            className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 ${any ? "border-card-border bg-secondary text-foreground" : "border-border text-secondary-foreground"}`}
          >
            <input
              type="checkbox"
              data-testid="role-model-any"
              className="size-3.5 accent-(--primary)"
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
                className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 ${on ? "border-card-border bg-secondary text-foreground" : "border-border text-secondary-foreground"}`}
              >
                <input
                  type="checkbox"
                  data-testid="role-model"
                  className="size-3.5 accent-(--primary)"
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
        <span className={caption}>Instrucciones · van delante de cada encargo de este rol</span>
        <textarea
          data-testid="role-instructions"
          rows={4}
          value={rol.instrucciones}
          placeholder="Eres especialista en front. Usa los tokens de docs/design/README.md…"
          onChange={(event) => setRol({ ...rol, instrucciones: event.target.value })}
          className={area}
        />
      </label>
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1">
        <Button variant="ghost" data-testid="role-cancel" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" variant="primary" data-testid="role-save" disabled={disabled || rol.nombre.trim() === ""}>
          Guardar
        </Button>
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
    // Va dentro de Ajustes → Roles, que pone el título de la sección.
    <section id="settings-roles" data-testid="roles-settings" aria-label="Roles">
      <p className="mt-6 text-compact text-muted-foreground">
        El orquestador elige a quién llamar según «Cuándo usarlo». Cada proyecto enciende los que quiera y limita
        sus modelos desde Orquestar → Equipo.
      </p>

      <h4 className="axes-ui mt-6 mb-3 text-base font-semibold text-foreground">Orquestador</h4>
      <div className="divide-y divide-border rounded-xl border border-card-border">
        <div className="px-4 py-3">
          <label htmlFor="orchestrator-instructions" className="text-base text-foreground">
            Lo que se le dice a todo orquestador
          </label>
          <textarea
            id="orchestrator-instructions"
            data-testid="orchestrator-instructions"
            rows={2}
            value={note}
            placeholder="Planifica y reparte; no escribas código tú mismo. Usa QA al final."
            onChange={(event) => setNote(event.target.value)}
            className={area}
          />
          {note.trim() !== orchestratorInstructions && (
            <div className="mt-2 flex justify-end gap-1">
              <Button variant="ghost" onClick={() => setNote(orchestratorInstructions)}>
                Descartar
              </Button>
              <Button
                variant="primary"
                data-testid="orchestrator-save"
                disabled={disabled}
                onClick={() => void save({ type: "set_orchestrator_instructions", instrucciones: note })}
              >
                Guardar
              </Button>
            </div>
          )}
        </div>
      </div>

      <h4 className="axes-ui mt-8 mb-3 text-base font-semibold text-foreground">Roles de worker</h4>
      <div className="rounded-xl border border-card-border">
        <ul data-testid="roles" className="divide-y divide-border">
          {roles.map((rol) => {
            const provider = providers.find((candidate) => candidate.id === rol.agente);
            return (
              <li
                key={rol.id}
                data-testid="role-row"
                data-role={rol.id}
                className="px-4 py-2.5"
              >
                <div className="flex items-center gap-2 text-base">
                  <ProviderBadge provider={provider} agent={rol.agente} />
                  <span className="min-w-0 truncate text-foreground">{rol.nombre}</span>
                  <span className="min-w-0 flex-1 truncate text-compact text-muted-foreground" data-testid="role-models">
                    {modelsSummary(provider, rol.modelos)}
                    {rol.permisos && ` · ${modeLabel(rol.permisos)}`}
                  </span>
                  <IconButton
                    data-testid="role-edit"
                    label={`Editar ${rol.nombre}`}
                    size={24}
                    aria-expanded={editing === rol.id}
                    disabled={disabled}
                    onClick={() => setEditing(editing === rol.id ? null : rol.id)}
                  >
                    <IconEdit />
                  </IconButton>
                  <IconButton
                    data-testid="role-remove"
                    label={`Borrar el rol ${rol.nombre}`}
                    size={24}
                    disabled={disabled}
                    onClick={() => void save({ type: "remove_role", rol: rol.id })}
                    className="enabled:hover:text-error"
                  >
                    <IconClose />
                  </IconButton>
                </div>
                {rol.descripcion && <p className="pl-6 text-compact text-muted-foreground">{rol.descripcion}</p>}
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
          <p className="px-4 py-3 text-base text-secondary-foreground">Sin roles, ningún orquestador puede delegar.</p>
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
        <Button
          variant="ghost"
          data-testid="role-new"
          disabled={disabled}
          icon={<IconPlus />}
          onClick={() => setEditing("nuevo")}
          className="mt-2 -ml-2.5"
        >
          Nuevo rol
        </Button>
      )}
    </section>
  );
}
