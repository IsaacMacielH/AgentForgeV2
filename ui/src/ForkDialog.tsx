import { type JSX, useState } from "react";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Select } from "./ui/Select";

export function ForkDialog({
  conversation,
  message,
  providers,
  onForked,
  onClose,
}: {
  conversation: ConversationInfo;
  message: string;
  providers: ProviderInfo[];
  onForked: (id: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [agente, setAgente] = useState(conversation.conversacion.agente);
  const [modelo, setModelo] = useState(conversation.conversacion.modelo ?? "");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const currentProvider = providers.find((p) => p.id === agente);
  const agentOptions = providers.map((p) => ({ value: p.id, label: p.nombre }));
  const modelOptions = [
    { value: "", label: "El predeterminado" },
    ...(currentProvider?.modelos ?? []).map((m) => ({
      value: m.id,
      label: m.nombre,
    })),
  ];

  const handleCreate = async () => {
    if (!agente) return;
    setSubmitting(true);
    setError(null);
    const result = await send({
      type: "fork_conversation",
      conversation: conversation.conversacion.id,
      message,
      agente: agente || null,
      modelo: modelo || null,
    });
    setSubmitting(false);

    if (result.type === "error") {
      setError(result.message);
    } else if (result.type === "conversation") {
      onForked(result.info.conversacion.id);
    }
  };

  return (
    <Dialog
      testId="fork-dialog"
      title="Seguir en otra conversación"
      width={480}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" data-testid="fork-cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            data-testid="fork-create"
            disabled={submitting || !agente}
            onClick={() => void handleCreate()}
          >
            Crear
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          La conversación nueva empieza con todo lo dicho hasta ese mensaje. El agente lo recibe como historia: no
          continúa la misma sesión de la CLI.
        </p>

        {conversation.conversacion.modo_permisos === "acceso_total" && (
          <p className="text-sm text-muted-foreground">
            Empezará en Aceptar ediciones: el acceso total se confirma en cada conversación.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">CLI</span>
            <Select
              label="CLI"
              testId="fork-agent"
              value={agente}
              onChange={(next) => {
                setAgente(next);
                if (next === conversation.conversacion.agente) {
                  setModelo(conversation.conversacion.modelo ?? "");
                } else {
                  setModelo("");
                }
                setError(null);
              }}
              options={agentOptions}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">Modelo</span>
            <Select
              label="Modelo"
              testId="fork-model"
              value={modelo}
              onChange={(next) => {
                setModelo(next);
                setError(null);
              }}
              options={modelOptions}
            />
          </div>
        </div>

        {error && (
          <p role="alert" data-testid="fork-error" className="text-sm text-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
