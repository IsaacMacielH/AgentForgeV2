// Franja de herramientas (inventory.md, 3): 40 px sobre el lienzo, de lado a lado. A la izquierda, sobre la
// barra lateral, la marca y los botones de icono de 28 px; luego la miga «Proyecto / Conversación», que
// empieza a 16 px del borde de la tarjeta; a la derecha, las acciones de la vista.
import type { ReactNode } from "react";
import { IconArrowBack, IconArrowForward, IconSearch, IconSideNavigation } from "./icons";
import { IconButton } from "./ui/IconButton";
import { shortcutLabel } from "./shortcuts";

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
        <IconButton
          data-testid="logo"
          label="Conversación nueva"
          aria-description="AgentForge"
          onClick={onNew}
          className="mr-1 text-foreground"
        >
          {/* Marcador de la marca hasta que haya logo (icons.md, «Marca de AgentForge»). */}
          <span aria-hidden className="axes-ui text-sm font-bold tracking-tight">
            AF
          </span>
        </IconButton>
        <IconButton
          data-testid="toggle-sidebar"
          label="Mostrar u ocultar la barra lateral"
          shortcut={shortcutLabel("toggle-sidebar")}
          aria-expanded={sidebarOpen}
          aria-controls="sidebar"
          onClick={onToggleSidebar}
        >
          <IconSideNavigation />
        </IconButton>
        <IconButton data-testid="go-back" label="Atrás" shortcut={shortcutLabel("back")} disabled={!canBack} onClick={onBack}>
          <IconArrowBack />
        </IconButton>
        <IconButton data-testid="go-forward" label="Adelante" shortcut={shortcutLabel("forward")} disabled={!canForward} onClick={onForward}>
          <IconArrowForward />
        </IconButton>
        <IconButton data-testid="open-search" label="Buscar" shortcut={shortcutLabel("search")} onClick={onSearch}>
          <IconSearch />
        </IconButton>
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
