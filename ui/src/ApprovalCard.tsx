import { useState } from "react";
import type { ApprovalDecision } from "./generated/ApprovalDecision";
import type { ApprovalPreview } from "./generated/ApprovalPreview";
import type { PendingApproval } from "./generated/PendingApproval";

const primary =
  "rounded-control bg-ink px-3 py-1.5 text-[13px] font-medium text-sidebar hover:opacity-90";
const secondary =
  "rounded-control border border-line-strong px-3 py-1.5 text-[13px] font-medium hover:bg-hover";
const ghost = "rounded-control px-3 py-1.5 text-[13px] text-ink-soft hover:bg-hover";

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
      className="mt-3 max-h-40 overflow-auto rounded-control bg-sidebar p-2.5 font-mono text-[12.5px] whitespace-pre-wrap break-words"
    >
      {text}
    </pre>
  );
}

/** Justo encima del compositor (D6). Ningún botón tiene el foco: Enter nunca permite por accidente. */
export function ApprovalCard({
  approvals,
  disabled,
  onResolve,
}: {
  approvals: PendingApproval[];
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
    <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
      <section
        aria-label="Petición de permiso"
        data-testid="approval-card"
        className="rounded-card border border-attention-line bg-surface p-4"
      >
        <h3 className="flex items-center gap-2 text-[14px] font-medium" data-testid="approval-summary">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-attention" />
          {approval.summary}
        </h3>
        <p className="mt-0.5 pl-4 text-[13px] text-ink-soft" data-testid="approval-reason">
          {approval.reason}
        </p>
        {approval.durable && (
          <p className="mt-0.5 pl-4 text-[13px] text-ink-soft" data-testid="approval-durable">
            Claude dejó de esperar: al responder, retoma la conversación.
          </p>
        )}
        <Preview preview={approval.preview} />
        {approval.remember_blocked && (
          <p className="mt-2 text-[13px] text-ink-soft" data-testid="remember-blocked">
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
              className="min-w-0 flex-1 rounded-control border border-line-strong bg-canvas px-3 py-1.5 text-[13px]"
            />
            <button type="submit" className={secondary} data-testid="approval-tell-send">
              Enviar
            </button>
            <button type="button" className={ghost} onClick={() => setTelling(false)}>
              Volver
            </button>
          </form>
        ) : (
          <div className="relative mt-3 flex flex-wrap items-center gap-2">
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
                <span className="text-xs text-ink-soft" data-testid="approval-count">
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
                className="absolute bottom-full left-0 z-10 mb-1 w-80 rounded-control border border-line-strong bg-raised p-1 shadow-lg"
              >
                <p className="px-2 py-1 text-xs text-ink-faint">
                  Recordar: {approval.remember_subject}
                </p>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="approval-remember-conversation"
                  className="block w-full rounded-control px-2 py-1.5 text-left text-[13px] hover:bg-hover"
                  onClick={() => answer({ type: "allow", remember: "conversacion" })}
                >
                  En esta conversación
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="approval-remember-always"
                  className="block w-full rounded-control px-2 py-1.5 text-left text-[13px] hover:bg-hover"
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
