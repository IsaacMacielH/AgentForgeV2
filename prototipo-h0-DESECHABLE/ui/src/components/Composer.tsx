import { useCallback, useState } from "react";
import { ArrowUp, Branch, Chevron, Folder, Plus, ProviderMark, Shield } from "./Icons";
import { AgentMenu, ModeMenu } from "./menus";
import { PERMISSION_MODES } from "../fixtures";

type Variant = "home" | "conversation" | "canvas";

type Props = {
  variant: Variant;
  working?: boolean;
  onSend: (text: string) => void;
  onStop?: () => void;
};

const PLACEHOLDER: Record<Variant, string> = {
  home: "Pídele algo al agente. @ para mencionar, / para acciones",
  conversation: "Añade algo mientras trabaja",
  canvas: "Añade algo mientras trabaja",
};

export function Composer({ variant, working = false, onSend, onStop }: Props) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState("ask");
  const [menu, setMenu] = useState<"agent" | "mode" | null>(null);
  const [form, setForm] = useState<"direct" | "orchestrate">("direct");
  const closeMenu = useCallback(() => setMenu(null), []);
  const home = variant === "home";
  const canvas = variant === "canvas";
  const modeName = PERMISSION_MODES.find((m) => m.id === mode)?.name;

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText("");
  };

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      className={`relative border border-strong bg-surface ${canvas ? "rounded-[14px]" : "rounded-composer"}`}
    >
      <label htmlFor={`mensaje-${variant}`} className="sr-only">Mensaje</label>
      <textarea
        id={`mensaje-${variant}`}
        data-testid="composer-input"
        rows={home ? 2 : 1}
        value={text}
        placeholder={PLACEHOLDER[variant]}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
        }}
        className={`block w-full resize-none rounded-t-composer bg-transparent text-text outline-0 placeholder:text-faint ${home ? "px-4 pt-4 pb-2 text-[15px]" : "px-3.5 pt-3 pb-1"}`}
      />
      <div className={`flex items-center gap-1 ${home ? "px-2.5 pt-2 pb-2.5" : "px-2 pt-1 pb-2"}`}>
        <button type="button" aria-label="Añadir archivos o contexto" className="icon-btn size-[30px] text-secondary"><Plus size={15} /></button>
        <div className="relative">
          <button type="button" data-testid="agent-button" onClick={() => setMenu(menu === "agent" ? null : "agent")} className="control flex h-[30px] items-center gap-[7px] rounded-lg px-2 text-[13px] font-medium">
            <ProviderMark letter="C" color="#D9775F" />
            Opus 5.5 {!canvas && <span className="font-normal text-faint">Alto</span>}
            {home && <span className="text-faint"><Chevron /></span>}
          </button>
          {menu === "agent" && <AgentMenu onClose={closeMenu} />}
        </div>
        <span className="flex-1" />
        <div className="relative">
          <button type="button" data-testid="mode-button" onClick={() => setMenu(menu === "mode" ? null : "mode")} className="control flex h-[30px] items-center gap-1.5 rounded-lg px-2 text-[13px] text-secondary">
            {!canvas && <Shield />}
            {modeName}
            {home && <span className="text-faint"><Chevron /></span>}
          </button>
          {menu === "mode" && <ModeMenu mode={mode} onPick={(id) => { setMode(id); closeMenu(); }} onClose={closeMenu} />}
        </div>
        {working ? (
          <button type="button" aria-label="Detener" data-testid="composer-stop" onClick={onStop} className="ml-1 flex size-[30px] items-center justify-center rounded-full bg-text">
            <span aria-hidden="true" className="size-2.5 rounded-[2px] bg-canvas" />
          </button>
        ) : (
          <button type="submit" aria-label="Enviar" data-testid="composer-send" className="ml-1 flex size-8 items-center justify-center rounded-full bg-text text-canvas"><ArrowUp /></button>
        )}
      </div>
      {home && (
        <div className="flex items-center gap-1 rounded-b-composer border-t border-line bg-band px-2.5 py-1.5 text-[13px] text-secondary">
          <button type="button" className="control flex h-7 items-center gap-1.5 rounded-md px-2"><Folder size={13} />AgentForgeV2</button>
          <button type="button" aria-label="Añadir carpeta" className="icon-btn size-7 rounded-md"><Plus size={12} /></button>
          <button type="button" className="control flex h-7 items-center gap-1.5 rounded-md px-2 font-code text-xs"><Branch />main</button>
          <span className="flex-1" />
          <div role="group" aria-label="Forma de trabajo" className="flex rounded-lg bg-sidebar p-0.5">
            <button type="button" aria-pressed={form === "direct"} onClick={() => setForm("direct")} className={`h-6 rounded-md px-2.5 text-xs ${form === "direct" ? "bg-hover font-medium text-text" : "text-secondary"}`}>Directo</button>
            <button type="button" aria-pressed={form === "orchestrate"} onClick={() => setForm("orchestrate")} className={`h-6 rounded-md px-2.5 text-xs ${form === "orchestrate" ? "bg-hover font-medium text-text" : "text-secondary"}`}>Orquestar</button>
          </div>
        </div>
      )}
      {variant === "conversation" && (
        <div className="flex items-center gap-3 rounded-b-composer border-t border-line bg-band px-3.5 py-[5px] text-[12.5px] text-secondary">
          <span>AgentForgeV2</span>
          <span>D:\Apps\medidas</span>
          <span className="font-code text-xs">main</span>
          <span className="flex-1" />
          <span>Directo</span>
        </div>
      )}
    </form>
  );
}
