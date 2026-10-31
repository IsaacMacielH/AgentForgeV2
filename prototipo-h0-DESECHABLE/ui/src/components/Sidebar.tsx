import { Folder, Plus, Search, SidebarIcon, Sliders } from "./Icons";
import { CONVERSATION_TITLE } from "../fixtures";

export type SidebarVariant = "home" | "conversation" | "canvas";

function Dot({ color, label }: { color: string; label?: string }) {
  return <span role={label ? "img" : undefined} aria-label={label} className="size-[7px] flex-none rounded-full" style={{ background: color }} />;
}

function SpaceHeader({ name, className = "" }: { name: string; className?: string }) {
  return (
    <div className={`flex h-[34px] items-center gap-2 px-2.5 font-medium ${className}`}>
      <span className="text-secondary"><Folder /></span>
      {name}
    </div>
  );
}

type Props = {
  variant: SidebarVariant;
  pendingPermission: boolean;
  onHome: () => void;
  onConversation: () => void;
  onCollapse: () => void;
};

export function Sidebar({ variant, pendingPermission, onHome, onConversation, onCollapse }: Props) {
  const canvas = variant === "canvas";
  const home = variant === "home";
  const inboxCount = pendingPermission ? 2 : 1;

  return (
    <nav
      aria-label="Barra lateral"
      data-testid="sidebar"
      className={`sidebar flex flex-none flex-col border-r border-elevated pb-3 ${canvas ? "w-60 px-2.5" : "w-[272px] px-3"}`}
    >
      <div data-tauri-drag-region className="flex h-11 items-center gap-1">
        <span data-tauri-drag-region className="flex-1 pl-1 font-semibold tracking-[-0.01em]">AgentForge</span>
        <button aria-label="Plegar barra lateral" onClick={onCollapse} className="icon-btn size-8 text-secondary"><SidebarIcon /></button>
      </div>

      <button onClick={onHome} className={`control flex h-9 items-center gap-2 rounded-[10px] border px-2.5 text-left font-medium ${home ? "border-strong bg-elevated" : "border-line"}`}>
        <Plus />
        <span className="flex-1">Nueva conversación</span>
        {!canvas && <span className="text-xs font-normal text-faint">Ctrl N</span>}
      </button>

      {!canvas && (
        <button className="control mt-0.5 flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-left text-secondary">
          <Search />
          <span className="flex-1">Buscar</span>
          <span className="text-xs text-faint">Ctrl K</span>
        </button>
      )}

      {variant === "conversation" && (
        <>
          <div className="mt-5 mb-1 flex items-center px-2.5">
            <h2 className="flex-1 text-xs font-medium text-attention">Inbox</h2>
            <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-attention text-[11px] font-semibold text-canvas">{inboxCount}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            {pendingPermission && (
              <button onClick={onConversation} className="control flex flex-col rounded-lg bg-elevated px-2.5 py-[7px] text-left">
                <span className="flex items-center gap-2 font-medium"><Dot color="var(--attention)" />Pide permiso</span>
                <span className="pl-[15px] text-xs text-secondary">{CONVERSATION_TITLE}</span>
              </button>
            )}
            <button className="control flex flex-col rounded-lg px-2.5 py-[7px] text-left">
              <span className="flex items-center gap-2 font-medium"><Dot color="var(--success)" />Terminó</span>
              <span className="pl-[15px] text-xs text-secondary">Contratos de af-core</span>
            </button>
          </div>
        </>
      )}

      <div className="mt-5 mb-1 flex items-center px-2.5">
        <h2 className="flex-1 text-xs font-medium text-faint">Espacios</h2>
        {!canvas && <button aria-label="Abrir carpeta" className="icon-btn size-7 text-secondary"><Plus /></button>}
      </div>

      <div className="flex flex-col gap-px">
        <SpaceHeader name="AgentForgeV2" />
        <button
          data-testid="open-conversation"
          onClick={onConversation}
          className={`control flex h-[34px] items-center gap-2 rounded-lg pr-2.5 pl-8 text-left ${home ? "text-secondary" : "bg-surface"}`}
        >
          <span className="flex-1 truncate">{CONVERSATION_TITLE}</span>
          {home && <span className="text-xs text-faint">2 h</span>}
          {variant === "conversation" && pendingPermission && <Dot color="var(--attention)" label="Pide permiso" />}
          {canvas && <Dot color="var(--text-secondary)" label="Trabajando" />}
        </button>
        <div className="flex h-[34px] items-center gap-2 pr-2.5 pl-8 text-secondary">
          <span className="flex-1 truncate">Contratos de af-core</span>
          {home && <span className="text-xs text-faint">1 d</span>}
          {variant === "conversation" && <Dot color="var(--success)" label="Terminó, sin ver" />}
        </div>
        {!canvas && <SpaceHeader name="AgentForge" className="mt-1.5" />}
      </div>

      <div className="flex-1" />
      {!canvas && (
        <button className="control flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-left text-secondary">
          <Sliders />
          Ajustes
        </button>
      )}
    </nav>
  );
}
