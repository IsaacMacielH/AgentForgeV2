// Franja de herramientas (inventory.md, 3): 40 px sobre el lienzo, de lado a lado. A la izquierda, sobre la
// barra lateral, la marca y los botones de icono de 28 px; luego la miga «Proyecto / Conversación», que
// empieza a 16 px del borde de la tarjeta; a la derecha, las acciones de la vista.
import type { ReactNode } from "react";
import { IconArrowBack, IconArrowForward, IconSearch, IconSideNavigation } from "./icons";

/** Botón de icono de la franja: 28 px, icono en tono secundario y fondo al pasar el ratón (interactions.md). */
export const TOOL_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-lg text-secondary-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-secondary-foreground";

export function Toolbar({
  sidebarOpen,
  sidebarWidth,
  crumbs,
  actions,
  canBack,
  canForward,
  onToggleSidebar,
  onSearch,
  onNew,
  onBack,
  onForward,
}: {
  sidebarOpen: boolean;
  /** Con la barra a la vista, la parte izquierda mide lo mismo que ella: la miga empieza sobre la tarjeta. */
  sidebarWidth: number;
  crumbs: { project: string; title: string } | null;
  actions?: ReactNode;
  canBack: boolean;
  canForward: boolean;
  onToggleSidebar: () => void;
  onSearch: () => void;
  onNew: () => void;
  onBack: () => void;
  onForward: () => void;
}) {
  return (
    <header className="flex h-10 shrink-0 items-center" data-testid="toolbar">
      <h1 className="sr-only">AgentForge</h1>
      <div
        className="flex shrink-0 items-center gap-1 pl-3.5"
        style={sidebarOpen ? { width: sidebarWidth + 1 } : undefined}
        data-testid="toolbar-start"
      >
        <button
          type="button"
          data-testid="logo"
          aria-label="AgentForge: conversación nueva"
          title="Conversación nueva"
          onClick={onNew}
          className={`${TOOL_BUTTON} mr-1 text-foreground`}
        >
          {/* Marcador de la marca hasta que haya logo (icons.md, «Marca de AgentForge»). */}
          <span aria-hidden className="axes-ui text-sm font-bold tracking-tight">
            AF
          </span>
        </button>
        <button
          type="button"
          data-testid="toggle-sidebar"
          aria-label="Mostrar u ocultar la barra lateral"
          title="Mostrar u ocultar la barra lateral (Ctrl + B)"
          aria-expanded={sidebarOpen}
          aria-controls="sidebar"
          onClick={onToggleSidebar}
          className={TOOL_BUTTON}
        >
          <IconSideNavigation />
        </button>
        <button
          type="button"
          data-testid="go-back"
          aria-label="Atrás"
          title="Atrás (Ctrl + [ o Alt + ←)"
          disabled={!canBack}
          onClick={onBack}
          className={TOOL_BUTTON}
        >
          <IconArrowBack />
        </button>
        <button
          type="button"
          data-testid="go-forward"
          aria-label="Adelante"
          title="Adelante (Ctrl + ] o Alt + →)"
          disabled={!canForward}
          onClick={onForward}
          className={TOOL_BUTTON}
        >
          <IconArrowForward />
        </button>
        <button
          type="button"
          data-testid="open-search"
          aria-label="Buscar (Ctrl + K)"
          title="Buscar (Ctrl + K)"
          onClick={onSearch}
          className={TOOL_BUTTON}
        >
          <IconSearch />
        </button>
      </div>
      <nav aria-label="Ubicación" className="flex min-w-0 flex-1 items-center pl-4">
        {crumbs && (
          <p className="flex min-w-0 items-center gap-1.5 text-base text-secondary-foreground">
            <span className="max-w-60 shrink-0 truncate" data-testid="crumb-project">
              {crumbs.project}
            </span>
            <span aria-hidden className="text-muted-foreground">
              /
            </span>
            <span className="min-w-0 truncate" data-testid="title" aria-current="page">
              {crumbs.title}
            </span>
          </p>
        )}
      </nav>
      {actions && <div className="flex shrink-0 items-center gap-1 pr-2 pl-3">{actions}</div>}
    </header>
  );
}
