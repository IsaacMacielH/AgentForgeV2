const ICON = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/**
 * Panel del título: no forma parte de la barra lateral, así que plegarla no lo mueve ni cambia su tamaño.
 * Con la barra plegada, la cabecera de la conversación ocupa la fila a su derecha (ver `App`).
 */
export function TitlePanel({
  sidebarOpen,
  onToggleSidebar,
  onSearch,
}: {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onSearch: () => void;
}) {
  const button =
    "flex size-8 shrink-0 items-center justify-center rounded-lg text-secondary-foreground hover:bg-secondary hover:text-foreground";
  return (
    <div className="h-11 border-b border-border">
      <div className="flex h-full w-[272px] items-center gap-1 border-r border-border bg-sidebar pr-2 pl-4">
        <h1 className="axes-ui min-w-0 flex-1 truncate text-base font-medium">AgentForge</h1>
        <button
          type="button"
          data-testid="toggle-sidebar"
          aria-label="Mostrar u ocultar la barra lateral"
          title="Mostrar u ocultar la barra lateral (Ctrl + B)"
          aria-expanded={sidebarOpen}
          onClick={onToggleSidebar}
          className={button}
        >
          <svg {...ICON}>
            <rect x={1.5} y={2.5} width={13} height={11} rx={2} />
            <line x1={6} y1={2.5} x2={6} y2={13.5} />
          </svg>
        </button>
        <button
          type="button"
          data-testid="open-search"
          aria-label="Buscar (Ctrl + K)"
          title="Buscar (Ctrl + K)"
          onClick={onSearch}
          className={button}
        >
          <svg {...ICON}>
            <circle cx={7} cy={7} r={4.5} />
            <line x1={10.5} y1={10.5} x2={14} y2={14} />
          </svg>
        </button>
      </div>
    </div>
  );
}
