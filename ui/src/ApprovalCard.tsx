// La tarjeta de permiso (D6): justo encima del compositor, con el borde de atención (--warning-border), el
// resumen con su punto amarillo, el motivo, lo que se va a ejecutar o escribir, y los botones en píldora.
import { useRef, useState } from "react";
import type { ApprovalDecision } from "./generated/ApprovalDecision";
import type { ApprovalPreview } from "./generated/ApprovalPreview";
import type { PendingApproval } from "./generated/PendingApproval";
import { IconChevronDown } from "./icons";
import { Button } from "./ui/Button";
import { TextInput } from "./ui/Field";
import { Menu } from "./ui/Menu";

function Preview({ preview }: { preview: ApprovalPreview }) {
  const text =
    preview.type === "command"
      ? preview.command
      : preview.type === "file"
        ? (preview.content ?? preview.path)
        : preview.input;
  return (
    <pre
      data-testid="approval-preview"
      className="mt-3 max-h-40 overflow-auto overscroll-contain rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm whitespace-pre-wrap break-words"
    >
      {text}
    </pre>
  );
}

/** Justo encima del compositor (D6). Ningún botón tiene el foco: Enter nunca permite por accidente. */
export function ApprovalCard({
  approvals,
  agentName,
  disabled,
  onResolve,
}: {
  approvals: PendingApproval[];
  agentName: string;
  disabled: boolean;
  onResolve: (ids: string[], decision: ApprovalDecision) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [telling, setTelling] = useState(false);
  const [text, setText] = useState("");
  const remember = useRef<HTMLButtonElement>(null);
  const approval = approvals[0];
  if (!approval) return null;
  const answer = (decision: ApprovalDecision) => {
    setMenu(false);
    setTelling(false);
    setText("");
    onResolve([approval.id], decision);
  };
  const all = approvals.map((a) => a.id);

  return (
    <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
      <section
        aria-label="Petición de permiso"
        data-testid="approval-card"
        className="rounded-xl border border-warning-border bg-card p-4 shadow-composer-card"
      >
        <h3 className="axes-ui flex items-center gap-2 text-base font-medium" data-testid="approval-summary">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
          {approval.summary}
        </h3>
        <p className="mt-0.5 pl-4 text-base text-secondary-foreground" data-testid="approval-reason">
          {approval.reason}
        </p>
        {approval.durable && (
          <p className="mt-0.5 pl-4 text-base text-secondary-foreground" data-testid="approval-durable">
            {agentName} dejó de esperar: al responder, retoma la conversación.
          </p>
        )}
        <Preview preview={approval.preview} />
        {approval.remember_blocked && (
          <p className="mt-2 text-base text-secondary-foreground" data-testid="remember-blocked">
            {approval.remember_blocked}
          </p>
        )}

        {telling ? (
          <form
            className="mt-3 flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              answer({ type: "deny", message: text.trim() || null });
            }}
          >
            <label className="sr-only" htmlFor="tell">
              Qué debe hacer en su lugar
            </label>
            <TextInput
              id="tell"
              // biome-ignore lint: al pedir decir qué hacer, se escribe ya.
              autoFocus
              value={text}
              data-testid="approval-tell-input"
              placeholder="Qué debe hacer en su lugar"
              onChange={(event) => setText(event.target.value)}
              className="mr-1 flex-1"
            />
            <Button type="submit" variant="primary" data-testid="approval-tell-send">
              Enviar
            </Button>
            <Button variant="ghost" onClick={() => setTelling(false)}>
              Volver
            </Button>
          </form>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-1">
            <Button
              variant="primary"
              disabled={disabled}
              data-testid="approval-allow"
              onClick={() => answer({ type: "allow", remember: null })}
            >
              Permitir
            </Button>
            {approval.remember_subject && (
              <Button
                ref={remember}
                disabled={disabled}
                aria-haspopup="menu"
                aria-expanded={menu}
                data-testid="approval-remember"
                onClick={() => setMenu(!menu)}
              >
                Permitir y recordar
                <IconChevronDown className="-mr-1 text-secondary-foreground" />
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={disabled}
              data-testid="approval-deny"
              onClick={() => answer({ type: "deny", message: null })}
            >
              Rechazar
            </Button>
            <Button variant="ghost" disabled={disabled} data-testid="approval-tell" onClick={() => setTelling(true)}>
              Decir qué hacer
            </Button>
            {approvals.length > 1 && (
              <span className="ml-auto flex items-center gap-1">
                <span className="mr-1 text-sm text-muted-foreground" data-testid="approval-count">
                  {approvals.length} peticiones
                </span>
                <Button
                  disabled={disabled}
                  data-testid="approval-allow-all"
                  onClick={() => onResolve(all, { type: "allow", remember: null })}
                >
                  Permitir todas
                </Button>
                <Button
                  variant="ghost"
                  disabled={disabled}
                  data-testid="approval-deny-all"
                  onClick={() => onResolve(all, { type: "deny", message: null })}
                >
                  Rechazar todas
                </Button>
              </span>
            )}
            {menu && approval.remember_subject && (
              <Menu
                label="Permitir y recordar"
                anchorRef={remember}
                side="top"
                width={300}
                onClose={() => setMenu(false)}
                items={[
                  { kind: "heading", label: `Recordar: ${approval.remember_subject}` },
                  {
                    kind: "action",
                    label: "En esta conversación",
                    testId: "approval-remember-conversation",
                    onAction: () => answer({ type: "allow", remember: "conversacion" }),
                  },
                  {
                    kind: "action",
                    label: "Siempre",
                    testId: "approval-remember-always",
                    onAction: () => answer({ type: "allow", remember: "siempre" }),
                  },
                ]}
              />
            )}
          </div>
        )}
      </section>
    </div>
  );
}
