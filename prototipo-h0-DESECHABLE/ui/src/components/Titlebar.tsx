import { getCurrentWindow } from "@tauri-apps/api/window";
import { Close, DiffIcon, Globe, Maximize, Minimize, SessionIcon, SidebarIcon, TerminalIcon } from "./Icons";

export function WindowButtons() {
  return (
    <div className="flex text-secondary">
      <button aria-label="Minimizar" data-testid="win-min" onClick={() => void getCurrentWindow().minimize()} className="win-btn"><Minimize /></button>
      <button aria-label="Maximizar" data-testid="win-max" onClick={() => void getCurrentWindow().toggleMaximize()} className="win-btn"><Maximize /></button>
      <button aria-label="Cerrar" data-testid="win-close" onClick={() => void getCurrentWindow().close()} className="win-btn close-btn"><Close /></button>
    </div>
  );
}

type Props = {
  title?: string;
  terminalOpen?: boolean;
  browserOpen?: boolean;
  sidebarCollapsed?: boolean;
  onToggleTerminal?: () => void;
  onToggleBrowser?: () => void;
  onExpandSidebar?: () => void;
};

function PanelToggle({ pressed, label, testid, onClick, children }: { pressed: boolean; label: string; testid: string; onClick?: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} aria-pressed={pressed} data-testid={testid} onClick={onClick} className={`icon-btn size-8 ${pressed ? "bg-elevated" : "text-secondary"}`}>
      {children}
    </button>
  );
}

export function Titlebar({ title, terminalOpen = false, browserOpen = false, sidebarCollapsed, onToggleTerminal, onToggleBrowser, onExpandSidebar }: Props) {
  // Sin título, es la barra de Inicio: solo los botones de ventana, sin borde.
  if (title === undefined) {
    return (
      <div data-tauri-drag-region className="flex h-11 flex-none items-center justify-end gap-0.5 pr-1 pl-4">
        {sidebarCollapsed && <button aria-label="Mostrar barra lateral" onClick={onExpandSidebar} className="icon-btn mr-auto size-8 text-secondary"><SidebarIcon /></button>}
        <WindowButtons />
      </div>
    );
  }
  return (
    <header data-tauri-drag-region className="flex h-11 flex-none items-center gap-0.5 border-b border-elevated pr-1 pl-5 bg-canvas">
      {sidebarCollapsed && <button aria-label="Mostrar barra lateral" onClick={onExpandSidebar} className="icon-btn mr-2 -ml-3 size-8 text-secondary"><SidebarIcon /></button>}
      <h1 data-tauri-drag-region className="flex-1 truncate text-sm font-medium">{title}</h1>
      <PanelToggle pressed={terminalOpen} label={terminalOpen ? "Terminal abierta" : "Abrir terminal"} testid="open-terminal" onClick={onToggleTerminal}><TerminalIcon /></PanelToggle>
      <PanelToggle pressed={browserOpen} label={browserOpen ? "Navegador abierto" : "Abrir navegador"} testid="open-browser" onClick={onToggleBrowser}><Globe /></PanelToggle>
      <button aria-label="Abrir diff" className="icon-btn size-8 text-secondary"><DiffIcon /></button>
      <button aria-label="Abrir panel de sesión" className="icon-btn size-8 text-secondary"><SessionIcon /></button>
      <span className="mx-1.5 h-[18px] w-px bg-line" />
      <WindowButtons />
    </header>
  );
}
