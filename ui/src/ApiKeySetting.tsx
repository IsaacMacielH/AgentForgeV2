// La clave de API de un proveedor de API, como Openference (H10-24). Se escribe aquí y el núcleo la guarda
// cifrada: nunca vuelve a la ventana, solo se sabe si hay una.

import { useState } from "react";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { Button } from "./ui/Button";
import { Field, TextInput } from "./ui/Field";

/** El estado de la clave, en una frase. */
export function keyStatus(provider: ProviderInfo): string | null {
  if (!provider.clave) return null;
  return provider.clave.guardada
    ? "Hay una clave guardada, cifrada para tu usuario de Windows."
    : "No hay ninguna clave guardada.";
}

export function ApiKeySetting({
  provider,
  disabled,
  save,
}: {
  provider: ProviderInfo;
  disabled: boolean;
  save: (command: Command) => Promise<CommandResult>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!provider.clave) return null;
  const saved = provider.clave.guardada;

  const send = async (clave: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const result = await save({ type: "set_provider_key", provider: provider.id, clave });
      if (result.type === "error") {
        setError(`No se guardó: ${result.message}.`);
        return;
      }
      setValue("");
    } catch {
      setError("No se guardó: el núcleo no respondió.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mt-3 flex flex-col gap-2"
      data-testid="api-key"
      data-provider={provider.id}
      data-saved={saved ? "true" : "false"}
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) void send(value);
      }}
    >
      <Field
        label={`Clave de API de ${provider.nombre}`}
        hint={`${provider.clave.ayuda} ${keyStatus(provider) ?? ""}`}
        error={error ?? undefined}
      >
        <TextInput
          type="password"
          data-testid="api-key-input"
          autoComplete="off"
          spellCheck={false}
          placeholder={saved ? "Escribe otra para sustituirla" : "Pega aquí tu clave"}
          value={value}
          disabled={disabled || busy}
          onChange={(event) => setValue(event.target.value)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" data-testid="api-key-save" disabled={disabled || busy || !value.trim()}>
          {saved ? "Sustituir clave" : "Guardar clave"}
        </Button>
        {saved && (
          <Button variant="ghost" data-testid="api-key-remove" disabled={disabled || busy} onClick={() => void send(null)}>
            Quitar clave
          </Button>
        )}
      </div>
    </form>
  );
}
