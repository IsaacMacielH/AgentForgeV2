import { useState } from "react";
import { Composer } from "../components/Composer";
import { Chevron, Folder } from "../components/Icons";
import { PermissionCard, type Decision } from "../components/PermissionCard";
import { Transcript } from "../transcript/Transcript";
import { PERMISSION_COMMAND } from "../fixtures";

export type PermissionResult = { decision: Decision } | null;

const RESULT_TEXT: Record<Decision, string> = {
  allow: "Permitiste",
  conversation: "Permitiste",
  always: "Permitiste siempre",
  reject: "Rechazaste",
};

function FixtureTurn({ compact }: { compact: boolean }) {
  const [open, setOpen] = useState(true);
  if (compact) {
    return (
      <>
        <div className="max-w-[85%] self-end rounded-[14px] bg-elevated px-[13px] py-[9px]">Abre la prueba en el navegador y mide la RAM con todo abierto.</div>
        <p className="m-0">La abro en el panel. El servidor de desarrollo está en la terminal, y el script sigue midiendo.</p>
        <div className="flex flex-col gap-[3px] text-[13px] text-secondary">
          <div>Abrió <span className="text-text">localhost:1420</span> en el navegador</div>
          <div>Ejecutó <span className="font-code text-xs text-text">npm run dev</span></div>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-secondary">
          <span aria-hidden="true" className="size-[7px] rounded-full bg-secondary" />
          Ejecutando medir-ram.ps1 · 42 s
        </div>
      </>
    );
  }
  return (
    <>
      <div className="max-w-[80%] self-end rounded-[14px] bg-elevated px-3.5 py-2.5">Mide la RAM de la prueba de H0. La plantilla está en D:\Apps\medidas</div>
      <div className="flex items-center gap-2 text-[13px] text-secondary">
        <Folder size={13} />
        Carpeta añadida: <span className="font-code text-xs text-text">D:\Apps\medidas</span>
        <button className="px-1.5 underline underline-offset-2">Quitar</button>
      </div>
      <p className="m-0">He leído la plantilla. Falta el script que suma los procesos de WebView2, así que lo escribo y lo pruebo.</p>
      <div className="flex flex-col gap-1 text-secondary">
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 py-0.5 text-left">
          Trabajó 1 min · leyó 3 archivos, editó 1
          <Chevron />
        </button>
        {open && (
          <div className="ml-1.5 flex flex-col gap-[3px] border-l border-line pl-3.5 text-[13px]">
            <div>Leyó <span className="text-text">plantilla.md</span> <span className="text-faint">D:\Apps\medidas</span></div>
            <div>Leyó <span className="text-text">04-plan.md</span> <span className="text-faint">AgentForgeV2</span></div>
            <div>Editó <span className="text-text">medir-ram.ps1</span> <span className="text-xs text-success">+24</span> <span className="text-xs text-danger">−0</span></div>
          </div>
        )}
      </div>
      <div className="overflow-hidden rounded-card border border-line text-[13px]">
        <div className="flex items-center gap-2 bg-surface px-3 py-2">
          <span className="flex-1 font-medium">1 archivo cambiado <span className="text-success">+24</span> <span className="text-danger">−0</span></span>
          <button className="control h-[26px] rounded-[7px] border border-strong px-2.5 text-xs">Revisar</button>
        </div>
        <div className="flex gap-2 border-t border-line px-3 py-[7px]">
          <span className="flex-1">medir-ram.ps1 <span className="text-faint">D:\Apps\medidas · sin Git, sin diff verificado</span></span>
          <span className="text-success">+24</span>
        </div>
      </div>
    </>
  );
}

type Props = {
  compact?: boolean;
  permission: PermissionResult;
  onDecide: (d: Decision) => void;
  sent: string[];
  onSend: (text: string) => void;
  streamActive: boolean;
  working: boolean;
  onStop: () => void;
};

export function Conversation({ compact = false, permission, onDecide, sent, onSend, streamActive, working, onStop }: Props) {
  const result = permission && (
    <div data-testid="perm-result" className="flex items-center gap-2 pt-3.5 text-[13px] text-secondary">
      <span className={permission.decision === "reject" ? "text-danger" : "text-success"}>{permission.decision === "reject" ? "×" : "✓"}</span>
      {RESULT_TEXT[permission.decision]} <span className="font-code text-xs text-text">{PERMISSION_COMMAND}</span>
      {permission.decision !== "reject" && permission.decision !== "always" && " en esta conversación"}
    </div>
  );
  const body = (
    <>
      <FixtureTurn compact={compact} />
      {sent.map((s, i) => (
        <div key={i} className="max-w-[80%] self-end rounded-[14px] bg-elevated px-3.5 py-2.5">{s}</div>
      ))}
      {result}
    </>
  );
  const composer = (variant: "canvas" | "conversation") => <Composer variant={variant} working={working} onSend={onSend} onStop={onStop} />;

  if (compact) {
    return (
      <section aria-label="Conversación" data-testid="screen-conversation" className="flex h-full min-w-0 flex-col gap-3 bg-canvas px-[18px] pt-[18px] pb-3">
        {streamActive ? <Transcript compact footer={result} /> : <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">{body}</div>}
        {!permission && <PermissionCard onDecide={onDecide} />}
        {composer("canvas")}
      </section>
    );
  }
  return (
    <div data-testid="screen-conversation" className="flex min-h-0 flex-1 flex-col bg-canvas">
      {streamActive ? (
        <Transcript compact={false} footer={result} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-6 pb-3">
          <div className="flex w-full max-w-[760px] flex-col gap-3.5">{body}</div>
        </div>
      )}
      <div className="flex justify-center px-6 pt-2 pb-4">
        <div className="flex w-full max-w-[760px] flex-col gap-2">
          {!permission && <PermissionCard onDecide={onDecide} />}
          {composer("conversation")}
        </div>
      </div>
    </div>
  );
}
