// La píldora de novedades de una CLI actualizada (`PP-09`): el resumen abre un panel con lo nuevo
// (comandos `/` y modos) y «Entendido» lo descarta en el núcleo, que deja de guardarlo. La usan el
// compositor, para el proveedor activo, y Ajustes → Proveedores, en la tarjeta de cada uno.
import { useRef, useState } from "react";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { IconChevronDown } from "./icons";
import { providerNewsSections, providerNewsSummary } from "./providerNewsText";
import { Button } from "./ui/Button";
import { Popover } from "./ui/Popover";

export function ProviderNews({
  provider,
  onDismiss,
  disabled = false,
  testId = "provider-whats-new",
  className = "",
}: {
  provider: ProviderInfo;
  /** Descarta el aviso en el núcleo (`dismiss_provider_news`). */
  onDismiss: (providerId: string) => void;
  disabled?: boolean;
  /** El `data-testid` de la píldora; el panel y el botón cuelgan de él. */
  testId?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const novedad = provider.novedad;
  const summary = providerNewsSummary(provider);
  if (!novedad || !summary) return null;
  const sections = providerNewsSections(novedad);
  return (
    <span className={`inline-flex ${className}`}>
      <button
        ref={anchor}
        type="button"
        data-testid={testId}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-card-border bg-card px-2.5 text-sm whitespace-nowrap text-foreground select-none enabled:hover:bg-secondary"
      >
        <span className="min-w-0 truncate">{summary}</span>
        <IconChevronDown className="shrink-0" />
      </button>
      {open && (
        <Popover
          label={`Novedades de ${provider.nombre}`}
          testId={`${testId}-panel`}
          anchorRef={anchor}
          side="top"
          align="start"
          width={320}
          onClose={() => setOpen(false)}
          className="p-3"
        >
          <p className="text-sm text-muted-foreground">
            {provider.nombre} {novedad.version_nueva} (antes {novedad.version_anterior}) trae esto nuevo:
          </p>
          {sections.map((section) => (
            <div key={section.titulo} className="mt-2">
              <p className="text-sm font-medium text-foreground">{section.titulo}</p>
              <ul className="mt-0.5 flex flex-col text-sm text-secondary-foreground">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-3 flex justify-end">
            <Button
              data-testid={`${testId}-dismiss`}
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onDismiss(provider.id);
              }}
            >
              Entendido
            </Button>
          </div>
        </Popover>
      )}
    </span>
  );
}
