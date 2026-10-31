import { useCallback, useState } from "react";
import { Chevron, Shield } from "./Icons";
import { Popover } from "./menus";
import { PERMISSION_COMMAND } from "../fixtures";

export type Decision = "allow" | "conversation" | "always" | "reject";

export function PermissionCard({ onDecide }: { onDecide: (d: Decision) => void }) {
  const [menu, setMenu] = useState(false);
  const close = useCallback(() => setMenu(false), []);
  // Sin autoFocus en ningún botón: Enter nunca permite por defecto (§3 del plan).
  return (
    <section aria-label="Permiso pendiente" data-testid="permission-card" className="rounded-[14px] border border-attention-line bg-surface px-3.5 py-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-[3px] flex-none text-attention"><Shield size={15} /></span>
        <div className="min-w-0 flex-1">
          <div className="font-medium">Claude quiere ejecutar un comando en D:\Apps\medidas</div>
          <div className="text-[13px] text-secondary">Pregunta porque estás en modo Preguntar. Para ejecutar el script de medición.</div>
        </div>
      </div>
      <pre className="my-2.5 rounded-lg bg-sidebar px-2.5 py-2 font-code text-[12.5px] leading-normal whitespace-pre-wrap">{PERMISSION_COMMAND}</pre>
      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
        <button data-testid="perm-allow" onClick={() => onDecide("allow")} className="h-8 rounded-lg bg-text px-3.5 font-medium text-canvas">Permitir</button>
        <div className="relative">
          <button data-testid="perm-remember" onClick={() => setMenu(!menu)} className="control flex h-8 items-center gap-1.5 rounded-lg border border-strong px-3">
            Permitir y recordar…
            <span className="text-faint"><Chevron /></span>
          </button>
          {menu && (
            <Popover onClose={close} className="bottom-full left-0 mb-2 w-[340px] bg-elevated text-sm">
              <button role="menuitem" onClick={() => onDecide("conversation")} className="control flex w-full flex-col rounded-lg px-2.5 py-[7px] text-left">
                <span className="font-medium">En esta conversación</span>
                <span className="text-[12.5px] text-secondary">Este comando no vuelve a preguntar hasta cerrarla</span>
              </button>
              <button role="menuitem" onClick={() => onDecide("always")} className="control flex w-full flex-col rounded-lg px-2.5 py-[7px] text-left">
                <span className="font-medium">Siempre</span>
                <span className="text-[12.5px] text-secondary">En cualquier conversación. Se edita en Ajustes</span>
              </button>
            </Popover>
          )}
        </div>
        <button data-testid="perm-reject" onClick={() => onDecide("reject")} className="control h-8 rounded-lg px-3 text-secondary">Rechazar</button>
        <button className="control h-8 rounded-lg px-3 text-secondary">Decir qué hacer</button>
      </div>
    </section>
  );
}
