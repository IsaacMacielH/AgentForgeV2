import { useState } from "react";
import type { ApprovalDecision } from "./generated/ApprovalDecision";
import type { ApprovalPreview } from "./generated/ApprovalPreview";
import type { PendingApproval } from "./generated/PendingApproval";

const primary =
  "rounded-lg bg-foreground px-3 py-1.5 text-base font-medium text-background hover:opacity-90";
const secondary =
  "rounded-lg border border-card-border px-3 py-1.5 text-base font-medium hover:bg-secondary";
const ghost = "rounded-lg px-3 py-1.5 text-base text-secondary-foreground hover:bg-secondary";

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
      className="mt-3 max-h-40 overflow-auto rounded-lg bg-background p-2.5 font-mono text-sm whitespace-pre-wrap break-words"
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
        className="rounded-xl border border-warning-border bg-card p-4"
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
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              answer({ type: "deny", message: text.trim() || null });
            }}
          >
            <label className="sr-only" htmlFor="tell">
              Qué debe hacer en su lugar
            </label>
            <input
              id="tell"
              autoFocus
              value={text}
              data-testid="approval-tell-input"
              placeholder="Qué debe hacer en su lugar"
              onChange={(event) => setText(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-card-border bg-background px-3 py-1.5 text-base"
            />
            <button type="submit" className={secondary} data-testid="approval-tell-send">
              Enviar
            </button>
            <button type="button" className={ghost} onClick={() => setTelling(false)}>
              Volver
            </button>
          </form>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={primary}
              disabled={disabled}
              data-testid="approval-allow"
              onClick={() => answer({ type: "allow", remember: null })}
            >
              Permitir
            </button>
            {approval.remember_subject && (
              <button
                type="button"
                className={secondary}
                disabled={disabled}
                aria-expanded={menu}
                data-testid="approval-remember"
                onClick={() => setMenu(!menu)}
              >
                Permitir y recordar… <span aria-hidden>▾</span>
              </button>
            )}
            <button
              type="button"
              className={ghost}
              disabled={disabled}
              data-testid="approval-deny"
              onClick={() => answer({ type: "deny", message: null })}
            >
              Rechazar
            </button>
            <button
              type="button"
              className={ghost}
              disabled={disabled}
              data-testid="approval-tell"
              onClick={() => setTelling(true)}
            >
              Decir qué hacer
            </button>
            {approvals.length > 1 && (
              <span className="ml-auto flex items-center gap-2">
                <span className="text-sm text-secondary-foreground" data-testid="approval-count">
                  {approvals.length} peticiones
                </span>
                <button
                  type="button"
                  className={secondary}
                  disabled={disabled}
                  data-testid="approval-allow-all"
                  onClick={() => onResolve(all, { type: "allow", remember: null })}
                >
                  Permitir todas
                </button>
                <button
                  type="button"
                  className={ghost}
                  disabled={disabled}
                  data-testid="approval-deny-all"
                  onClick={() => onResolve(all, { type: "deny", message: null })}
                >
                  Rechazar todas
                </button>
              </span>
            )}
            {menu && (
              <div
                role="menu"
                className="mt-1 w-full rounded-lg border border-card-border bg-muted p-1"
              >
                <p className="px-2 py-1 text-sm text-muted-foreground">
                  Recordar: {approval.remember_subject}
                </p>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="approval-remember-conversation"
                  className="block w-full rounded-lg px-2 py-1.5 text-left text-base hover:bg-secondary"
                  onClick={() => answer({ type: "allow", remember: "conversacion" })}
                >
                  En esta conversación
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="approval-remember-always"
                  className="block w-full rounded-lg px-2 py-1.5 text-left text-base hover:bg-secondary"
                  onClick={() => answer({ type: "allow", remember: "siempre" })}
                >
                  Siempre
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
