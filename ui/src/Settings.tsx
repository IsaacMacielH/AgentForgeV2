import { useState } from "react";
import type { Avisos } from "./generated/Avisos";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { Concesion } from "./generated/Concesion";
import type { Efecto } from "./generated/Efecto";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";
import type { Sujeto } from "./generated/Sujeto";
import { grantScope, grantSubject, MODES } from "./permissions";
import {
  limitsLine,
  originLabel,
  placeOf,
  placeOptions,
  placeValue,
  providerNotice,
  stateLabel,
} from "./picker";
import { RolesSettings } from "./RolesSettings";
import type { Versions } from "./store";

const cell = "border-b border-border px-3 py-2 text-left align-top text-base";
const input =
  "rounded-lg border border-card-border bg-card px-2 py-1.5 text-base";

type Kind = "comando" | "herramienta" | "ruta_lectura" | "ruta_escritura";

function buildSubject(kind: Kind, value: string): Sujeto {
  switch (kind) {
    case "comando":
      return { tipo: "comando", patron: value };
    case "herramienta":
      return { tipo: "herramienta", patron: value };
    case "ruta_lectura":
      return { tipo: "ruta", ruta: value, acceso: "lectura" };
    case "ruta_escritura":
      return { tipo: "ruta", ruta: value, acceso: "lectura_escritura" };
  }
}

export function Settings({
  versions,
  grants,
  providers,
  distros,
  avisos,
  roles,
  orchestratorInstructions,
  disabled,
  run,
  save,
  onClose,
}: {
  versions?: Versions;
  grants: Concesion[];
  providers: ProviderInfo[];
  distros: string[];
  avisos: Avisos;
  roles: Rol[];
  orchestratorInstructions: string;
  disabled: boolean;
  run: (command: Command) => void;
  /** Como `run`, pero dice cómo fue: el editor de roles sigue abierto si falla. */
  save: (command: Command) => Promise<CommandResult>;
  onClose: () => void;
}) {
  const [efecto, setEfecto] = useState<Efecto>("deny");
  const [kind, setKind] = useState<Kind>("comando");
  const [value, setValue] = useState("");

  return (
    <div data-testid="settings" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[860px] px-6 py-6">
        <header className="flex items-center justify-between">
          <h2 className="text-2xl font-medium">Ajustes</h2>
          <button
            type="button"
            data-testid="close-settings"
            onClick={onClose}
            className="rounded-lg border border-card-border px-3 py-1.5 text-base font-medium hover:bg-secondary"
          >
            Cerrar
          </button>
        </header>

        <h3 className="mt-6 text-lg font-medium">Concesiones</h3>
        <p className="mt-1 text-base text-secondary-foreground">
          Se evalúan así: rechazar, preguntar, permitir y, si ninguna aplica, lo que diga el modo.
          Rechazar siempre gana, también en Acceso total, en las CLIs que preguntan o admiten reglas.
          Agy no las recibe, y Codex solo cuando pregunta.
        </p>
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!value.trim()) return;
            run({
              type: "add_grant",
              efecto,
              sujeto: buildSubject(kind, value.trim()),
              ambito: { tipo: "todas" },
            });
            setValue("");
          }}
        >
          <label className="sr-only" htmlFor="grant-effect">
            Efecto
          </label>
          <select
            id="grant-effect"
            className={input}
            value={efecto}
            data-testid="grant-effect"
            onChange={(event) => setEfecto(event.target.value as Efecto)}
          >
            <option value="deny">Rechazar</option>
            <option value="ask">Preguntar</option>
            <option value="allow">Permitir</option>
          </select>
          <label className="sr-only" htmlFor="grant-kind">
            Tipo
          </label>
          <select
            id="grant-kind"
            className={input}
            value={kind}
            data-testid="grant-kind"
            onChange={(event) => setKind(event.target.value as Kind)}
          >
            <option value="comando">Comando</option>
            <option value="herramienta">Herramienta</option>
            <option value="ruta_escritura">Escribir en una ruta</option>
            <option value="ruta_lectura">Leer de una ruta</option>
          </select>
          <label className="sr-only" htmlFor="grant-value">
            Regla
          </label>
          <input
            id="grant-value"
            className={`${input} min-w-0 flex-1`}
            value={value}
            data-testid="grant-value"
            placeholder={kind === "comando" ? "cargo test *" : kind === "herramienta" ? "Write" : "D:\\Apps"}
            onChange={(event) => setValue(event.target.value)}
          />
          <button
            type="submit"
            disabled={disabled || !value.trim()}
            data-testid="grant-add"
            className="rounded-lg border border-card-border bg-muted px-3 py-1.5 text-base font-medium hover:bg-secondary disabled:opacity-50"
          >
            Añadir
          </button>
        </form>
        {grants.length === 0 ? (
          <p className="mt-4 text-base text-muted-foreground" data-testid="grants-empty">
            Todavía no hay ninguna.
          </p>
        ) : (
          <table className="mt-3 w-full border-collapse">
            <thead>
              <tr className="text-muted-foreground">
                <th className={cell}>Efecto</th>
                <th className={cell}>Sobre</th>
                <th className={cell}>Alcance</th>
                <th className={cell}>
                  <span className="sr-only">Quitar</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {grants.map((grant) => (
                <tr key={grant.id} data-testid="grant-row">
                  <td className={cell}>
                    {grant.efecto === "deny"
                      ? "Rechazar"
                      : grant.efecto === "ask"
                        ? "Preguntar"
                        : "Permitir"}
                  </td>
                  <td className={`${cell} font-mono text-sm break-all`}>{grantSubject(grant)}</td>
                  <td className={cell}>{grantScope(grant)}</td>
                  <td className={`${cell} text-right`}>
                    <button
                      type="button"
                      disabled={disabled}
                      data-testid="grant-remove"
                      onClick={() => run({ type: "remove_grant", grant: grant.id })}
                      className="text-secondary-foreground underline"
                    >
                      Quitar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h3 className="mt-8 text-lg font-medium">Avisos</h3>
        <p className="mt-1 text-base text-secondary-foreground">
          Con la ventana sin foco o cerrada: una petición, un fallo o un turno terminado. Al pulsar un aviso,
          vas a esa conversación.
        </p>
        <div className="mt-2 space-y-1 text-base">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              data-testid="notices-desktop"
              disabled={disabled}
              checked={avisos.escritorio}
              onChange={(event) =>
                run({ type: "set_notices", avisos: { ...avisos, escritorio: event.target.checked } })
              }
            />
            Avisos de escritorio
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              data-testid="notices-sound"
              disabled={disabled || !avisos.escritorio}
              checked={avisos.sonido}
              onChange={(event) =>
                run({ type: "set_notices", avisos: { ...avisos, sonido: event.target.checked } })
              }
            />
            Con sonido
          </label>
        </div>

        <RolesSettings
          roles={roles}
          orchestratorInstructions={orchestratorInstructions}
          providers={providers}
          disabled={disabled}
          save={save}
        />

        <h3 className="mt-8 text-lg font-medium">Modos</h3>
        <dl className="mt-2 space-y-1 text-base">
          {MODES.map((mode) => (
            <div key={mode.value} className="flex gap-2">
              <dt className="w-36 shrink-0 font-medium">{mode.label}</dt>
              <dd className="text-secondary-foreground">{mode.description}</dd>
            </div>
          ))}
        </dl>

        <h3 className="mt-8 text-lg font-medium">Cobertura por proveedor</h3>
        <p className="mt-1 text-base text-secondary-foreground">
          Lo que cada CLI hace de verdad en cada modo. Sale de lo que se midió: nada se presenta como
          barrera si no lo es.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse" data-testid="coverage">
            <thead>
              <tr className="text-muted-foreground">
                <th className={cell}>Modo</th>
                {providers.map((provider) => (
                  <th key={provider.id} className={cell}>
                    {provider.nombre}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MODES.map((row) => (
                <tr key={row.value}>
                  <td className={`${cell} font-medium`}>{row.label}</td>
                  {providers.map((provider) => {
                    const entry = provider.modos.find((mode) => mode.modo === row.value);
                    return (
                      <td
                        key={provider.id}
                        data-testid={`coverage-${provider.id}-${row.value}`}
                        title={entry?.descripcion}
                        className={`${cell} ${entry && !entry.barrera ? "text-warning" : "text-secondary-foreground"}`}
                      >
                        {entry?.cobertura ?? "No aplica"}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <td className={`${cell} font-medium`}>Tarjetas</td>
                {providers.map((provider) => (
                  <td key={provider.id} className={`${cell} text-secondary-foreground`}>
                    {provider.tarjetas ? "Sí" : "Ninguna, con aviso permanente"}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">En naranja, lo que la CLI no hace cumplir.</p>

        <h3 className="mt-8 text-lg font-medium">Proveedores y límites de uso</h3>
        <ul className="mt-2 space-y-3 text-base" data-testid="providers">
          {providers.map((provider) => (
            <li key={provider.id} data-testid="provider-detail" data-provider={provider.id}>
              <p>
                <span className="font-medium">{provider.nombre}</span>{" "}
                <span className="text-secondary-foreground">
                  {stateLabel(provider)} · {originLabel(provider.origen_modelos)}
                </span>
              </p>
              <p className="text-secondary-foreground" data-testid="provider-limits">
                {limitsLine(provider)}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-secondary-foreground">
                <label htmlFor={`donde-${provider.id}`}>Dónde se ejecuta</label>
                <select
                  id={`donde-${provider.id}`}
                  data-testid="provider-place"
                  data-provider={provider.id}
                  disabled={disabled}
                  value={placeValue(provider.donde)}
                  onChange={(event) =>
                    run({ type: "set_provider_place", provider: provider.id, donde: placeOf(event.target.value) })
                  }
                  className="rounded-lg border border-border bg-card px-2 py-1 text-sm"
                >
                  {placeOptions(provider, distros).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <span data-testid="provider-runs-in">
                  {provider.ejecuta_en ? `Ahora en ${provider.ejecuta_en}.` : "Aún sin localizar."}
                </span>
                {!provider.admite_wsl && <span>Solo en Windows.</span>}
              </p>
              {providerNotice(provider) && <p className="text-secondary-foreground">{providerNotice(provider)}</p>}
              {provider.aviso && <p className="text-warning">{provider.aviso}</p>}
            </li>
          ))}
        </ul>

        <h3 className="mt-8 text-lg font-medium">Versión</h3>
        <p className="mt-2 text-base text-secondary-foreground" data-testid="versions">
          {versions
            ? `AgentForge V2 ${versions.app}, con el núcleo ${versions.core}.`
            : "Sin conexión con el núcleo."}
          {versions && versions.app !== versions.core && (
            <span className="text-warning">
              {" "}
              La ventana y el núcleo son de versiones distintas: cierra AgentForge del todo y vuelve a abrirlo.
            </span>
          )}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Para actualizar, instala la versión nueva encima: tus conversaciones y concesiones se conservan.
        </p>
      </div>
    </div>
  );
}
