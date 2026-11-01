import { useState } from "react";
import type { Command } from "./generated/Command";
import type { Concesion } from "./generated/Concesion";
import type { Efecto } from "./generated/Efecto";
import type { Sujeto } from "./generated/Sujeto";
import { grantScope, grantSubject, MODES } from "./permissions";

const cell = "border-b border-line px-3 py-2 text-left align-top text-[13px]";
const input =
  "rounded-control border border-line-strong bg-surface px-2 py-1.5 text-[13px]";

/** La cobertura real por proveedor (`docs/v2/04-plan.md` §3). Nada se presenta como barrera si no lo es. */
const COVERAGE: { mode: string; claude: string; codex: string; opencode: string; agy: string }[] = [
  {
    mode: "Solo lectura",
    claude: "plan",
    codex: "read-only, on-request",
    opencode: "plan, permisos en ask",
    agy: "--mode plan, solo por prompt",
  },
  {
    mode: "Preguntar",
    claude: "manual con tarjetas",
    codex: "workspace-write: ver el informe de H3",
    opencode: "build, ask",
    agy: "No pregunta",
  },
  {
    mode: "Aceptar ediciones",
    claude: "acceptEdits con tarjetas",
    codex: "Igual que Preguntar",
    opencode: "edit: allow, resto ask",
    agy: "accept-edits",
  },
  {
    mode: "Automático",
    claude: "auto, decide su clasificador",
    codex: "No aplica",
    opencode: "No aplica",
    agy: "No aplica",
  },
  {
    mode: "Acceso total",
    claude: "bypassPermissions",
    codex: "danger-full-access, never",
    opencode: "Permisos en allow",
    agy: "accept-edits",
  },
  {
    mode: "Tarjetas",
    claude: "Herramienta approve",
    codex: "requestApproval",
    opencode: "session/request_permission",
    agy: "Ninguna, con aviso permanente",
  },
];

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
  grants,
  disabled,
  run,
  onClose,
}: {
  grants: Concesion[];
  disabled: boolean;
  run: (command: Command) => void;
  onClose: () => void;
}) {
  const [efecto, setEfecto] = useState<Efecto>("deny");
  const [kind, setKind] = useState<Kind>("comando");
  const [value, setValue] = useState("");

  return (
    <div data-testid="settings" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[860px] px-6 py-6">
        <header className="flex items-center justify-between">
          <h2 className="text-[20px] font-medium">Ajustes</h2>
          <button
            type="button"
            data-testid="close-settings"
            onClick={onClose}
            className="rounded-control border border-line-strong px-3 py-1.5 text-[13px] font-medium hover:bg-hover"
          >
            Cerrar
          </button>
        </header>

        <h3 className="mt-6 text-[15px] font-medium">Concesiones</h3>
        <p className="mt-1 text-[13px] text-ink-soft">
          Se evalúan así: rechazar, preguntar, permitir y, si ninguna aplica, lo que diga el modo.
          Rechazar siempre gana, también en Acceso total.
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
            className="rounded-control border border-line-strong bg-raised px-3 py-1.5 text-[13px] font-medium hover:bg-hover disabled:opacity-50"
          >
            Añadir
          </button>
        </form>
        {grants.length === 0 ? (
          <p className="mt-4 text-[13px] text-ink-faint" data-testid="grants-empty">
            Todavía no hay ninguna.
          </p>
        ) : (
          <table className="mt-3 w-full border-collapse">
            <thead>
              <tr className="text-ink-faint">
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
                  <td className={`${cell} font-mono text-[12.5px] break-all`}>{grantSubject(grant)}</td>
                  <td className={cell}>{grantScope(grant)}</td>
                  <td className={`${cell} text-right`}>
                    <button
                      type="button"
                      disabled={disabled}
                      data-testid="grant-remove"
                      onClick={() => run({ type: "remove_grant", grant: grant.id })}
                      className="text-ink-soft underline"
                    >
                      Quitar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h3 className="mt-8 text-[15px] font-medium">Modos</h3>
        <dl className="mt-2 space-y-1 text-[13px]">
          {MODES.map((mode) => (
            <div key={mode.value} className="flex gap-2">
              <dt className="w-36 shrink-0 font-medium">{mode.label}</dt>
              <dd className="text-ink-soft">{mode.description}</dd>
            </div>
          ))}
        </dl>

        <h3 className="mt-8 text-[15px] font-medium">Cobertura por proveedor</h3>
        <p className="mt-1 text-[13px] text-ink-soft">
          Lo que cada CLI hace de verdad en cada modo. Hoy solo funciona Claude; las demás llegan en H5.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse" data-testid="coverage">
            <thead>
              <tr className="text-ink-faint">
                <th className={cell}>Modo</th>
                <th className={cell}>Claude</th>
                <th className={cell}>Codex</th>
                <th className={cell}>OpenCode</th>
                <th className={cell}>Agy</th>
              </tr>
            </thead>
            <tbody>
              {COVERAGE.map((row) => (
                <tr key={row.mode}>
                  <td className={`${cell} font-medium`}>{row.mode}</td>
                  <td className={cell}>{row.claude}</td>
                  <td className={`${cell} text-ink-soft`}>{row.codex}</td>
                  <td className={`${cell} text-ink-soft`}>{row.opencode}</td>
                  <td className={`${cell} text-ink-soft`}>{row.agy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
