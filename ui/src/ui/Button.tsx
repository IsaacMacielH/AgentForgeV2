// Botón de texto (tokens.md, 3 y 4; interactions.md, «Estados»): píldora de 28 px con relleno de 10 y 6 de
// separación con el icono. El color al pasar el ratón cambia sin transición; el foco, con el anillo global.
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground shadow-send enabled:hover:bg-primary-hover aria-expanded:bg-primary-hover",
  secondary:
    "border border-border bg-secondary text-foreground enabled:hover:bg-sidebar-secondary aria-expanded:bg-sidebar-secondary",
  ghost:
    "text-secondary-foreground enabled:hover:bg-secondary enabled:hover:text-foreground focus-visible:bg-secondary focus-visible:text-foreground aria-expanded:bg-secondary aria-expanded:text-foreground",
  destructive: "text-error enabled:hover:bg-error-muted focus-visible:bg-error-muted aria-expanded:bg-error-muted",
};

const SIZE = {
  /** 28 px: el botón de texto pequeño de la referencia. */
  sm: "h-7 gap-1.5 px-2.5",
  /** ~estimado: 32 px para las acciones principales de un diálogo. */
  md: "h-8 gap-1.5 px-3",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: keyof typeof SIZE = "sm") {
  return `inline-flex shrink-0 cursor-default items-center justify-center rounded-full text-base font-medium whitespace-nowrap select-none disabled:cursor-not-allowed disabled:opacity-50 ${SIZE[size]} ${VARIANT[variant]}`;
}

export function Button({
  variant = "secondary",
  size = "sm",
  icon,
  className = "",
  type = "button",
  ref,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: keyof typeof SIZE;
  icon?: ReactNode;
  [data: `data-${string}`]: string | undefined;
}) {
  return (
    <button ref={ref} type={type} className={`${buttonClass(variant, size)} ${className}`} {...props}>
      {icon && <span className="-ml-0.5 flex shrink-0">{icon}</span>}
      {children}
    </button>
  );
}
