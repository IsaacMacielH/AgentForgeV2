import { type JSX, useState } from "react";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { defaultReviewer } from "./review";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Select } from "./ui/Select";

export function ReviewDialog({
  conversation,
  providers,
  onStarted,
  onClose,
}: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  onStarted: (reviewer: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [agente, setAgente] = useState(
    () => defaultReviewer(providers, conversation.conversacion.agente) ?? providers[0]?.id ?? "",
  );
  const [modelo, setModelo] = useState("");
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

  const handleStart = async () => {
    if (!agente) return;
    setSubmitting(true);
    setError(null);
    const result = await send({
      type: "start_review",
      conversation: conversation.conversacion.id,
      agente,
      modelo: modelo || null,
    });
    setSubmitting(false);

    if (result.type === "error") {
      setError(result.message);
    } else if (result.type === "conversation") {
      onStarted(result.info.conversacion.id);
    }
  };

  return (
    <Dialog
      testId="review-dialog"
      title="Pedir revisión"
      width={480}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" data-testid="review-cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            data-testid="review-start"
            disabled={submitting || !agente}
            onClick={() => void handleStart()}
          >
            Pedir revisión
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Otro agente lee los cambios del último turno, en solo lectura, y da su opinión. Gasta de su cuota.
        </p>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">CLI</span>
            <Select
              label="CLI"
              testId="review-agent"
              value={agente}
              onChange={(next) => {
                setAgente(next);
                setModelo("");
                setError(null);
              }}
              options={agentOptions}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">Modelo</span>
            <Select
              label="Modelo"
              testId="review-model"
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
          <p role="alert" data-testid="review-error" className="text-sm text-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
