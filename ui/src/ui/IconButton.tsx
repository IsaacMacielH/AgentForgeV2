// Botón de icono (tokens.md, 3; interactions.md, «Estados»): 20, 24 o 28 px. En reposo, el icono en tono
// secundario sin fondo; al pasar el ratón, con el foco o con su menú abierto, fondo --secondary e icono en
// --foreground. Su nombre sale en un tooltip, con el atajo si lo tiene.
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Tooltip } from "./Tooltip";

const SIZE = { 20: "size-5", 24: "size-6", 28: "size-7" } as const;

export function iconButtonClass(size: keyof typeof SIZE = 28, tone: "secondary" | "muted" = "secondary") {
  return `inline-flex shrink-0 cursor-default items-center justify-center rounded-full ${SIZE[size]} ${
    tone === "muted" ? "text-muted-foreground" : "text-secondary-foreground"
  } enabled:hover:bg-secondary enabled:hover:text-foreground focus-visible:bg-secondary focus-visible:text-foreground [&[aria-haspopup][aria-expanded=true]]:bg-secondary [&[aria-haspopup][aria-expanded=true]]:text-foreground aria-pressed:text-foreground disabled:cursor-not-allowed disabled:opacity-50`;
}

export function IconButton({
  label,
  shortcut,
  size = 28,
  tone = "secondary",
  tooltip = true,
  className = "",
  type = "button",
  ref,
  children,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  ref?: Ref<HTMLButtonElement>;
  /** Su nombre: `aria-label` y el texto del tooltip. */
  label: string;
  shortcut?: string;
  size?: keyof typeof SIZE;
  tone?: "secondary" | "muted";
  tooltip?: boolean;
  children: ReactNode;
  [data: `data-${string}`]: string | undefined;
}) {
  const button = (
    <button ref={ref} type={type} aria-label={label} className={`${iconButtonClass(size, tone)} ${className}`} {...props}>
      {children}
    </button>
  );
  return tooltip ? (
    <Tooltip content={label} shortcut={shortcut}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
