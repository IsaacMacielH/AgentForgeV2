// Argumentos adicionales (avanzado) de un proveedor, globales o de un proyecto (PP-12). Viven solo en
// el SQLite local del núcleo: este campo los edita y el error que devuelve el núcleo al guardar se
// muestra tal cual, en rojo, bajo el campo.
import { useEffect, useState } from "react";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { EspacioId } from "./generated/EspacioId";
import { joinArgs, mensajeSinArgumentos, splitArgs } from "./providerArgs";
import { Button } from "./ui/Button";

/** El campo de varias líneas: el mismo pozo que en Roles, con radio 12. */
const area =
  "mt-1 block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border aria-invalid:border-error";

function pista(proveedor: string, espacio: EspacioId | null): string {
  const base =
    proveedor === "codex"
      ? "Solo ajustes -c clave=valor permitidos (hoy: personality). Van antes de app-server en cada turno."
      : "Uno por línea o separados por espacios. Se pasan tal cual a la CLI en cada turno; los que gestiona AgentForge (permisos, protocolo, sesión) se rechazan al guardar.";
  return espacio ? `${base} Se suman a los argumentos globales de este proveedor.` : base;
}

export function ProviderArgsSetting({
  proveedor,
  nombre,
  espacio,
  valor,
  disabled,
  save,
  testIdPrefix,
}: {
  /** El identificador del proveedor (`claude`, `codex`, `opencode`, `agy`, `openference`). */
  proveedor: string;
  /** Su nombre visible, para el rótulo. */
  nombre: string;
  /** El proyecto al que aplica; `null` son los globales del proveedor. */
  espacio: EspacioId | null;
  /** Los tokens guardados ahora mismo en este ámbito. */
  valor: string[];
  disabled: boolean;
  save: (command: Command) => Promise<CommandResult>;
  testIdPrefix: string;
}) {
  const [texto, setTexto] = useState(() => joinArgs(valor));
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    setTexto(joinArgs(valor));
  }, [valor]);
  const sinArgumentos = mensajeSinArgumentos(proveedor);
  if (sinArgumentos) {
    return (
      <p className="mt-3 text-compact text-muted-foreground" data-testid={`${testIdPrefix}-note`}>
        {sinArgumentos}
      </p>
    );
  }
  const sucio = texto !== joinArgs(valor);
  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      const resultado = await save({
        type: "set_provider_args",
        proveedor,
        espacio,
        argumentos: splitArgs(texto),
      });
      if (resultado.type === "error") setError(resultado.message);
    } catch {
      setError("El núcleo no respondió.");
    } finally {
      setGuardando(false);
    }
  };
  const ambito = espacio ? " en este proyecto" : "";
  return (
    <form
      className="mt-3 flex flex-col gap-2"
      data-testid={testIdPrefix}
      data-provider={proveedor}
      onSubmit={(evento) => {
        evento.preventDefault();
        if (sucio) void guardar();
      }}
    >
      <label className="block" htmlFor={`${testIdPrefix}-input`}>
        <span className="text-base text-foreground">
          Argumentos adicionales (avanzado) · {nombre}
          {ambito}
        </span>
        <textarea
          id={`${testIdPrefix}-input`}
          data-testid={`${testIdPrefix}-input`}
          rows={2}
          value={texto}
          disabled={disabled || guardando}
          spellCheck={false}
          autoComplete="off"
          placeholder={proveedor === "codex" ? "-c personality=pragmatic" : "--fallback-model haiku"}
          className={`${area} font-mono`}
          aria-invalid={error ? true : undefined}
          onChange={(evento) => {
            setTexto(evento.target.value);
            setError(null);
          }}
        />
      </label>
      <p className="text-sm text-muted-foreground">{pista(proveedor, espacio)}</p>
      {error && (
        <p role="alert" className="text-sm text-error" data-testid={`${testIdPrefix}-error`}>
          {error}
        </p>
      )}
      {sucio && (
        <div className="flex gap-2">
          <Button
            type="submit"
            variant="primary"
            data-testid={`${testIdPrefix}-save`}
            disabled={disabled || guardando}
          >
            Guardar
          </Button>
          <Button
            variant="ghost"
            data-testid={`${testIdPrefix}-discard`}
            disabled={disabled || guardando}
            onClick={() => {
              setTexto(joinArgs(valor));
              setError(null);
            }}
          >
            Descartar
          </Button>
        </div>
      )}
    </form>
  );
}