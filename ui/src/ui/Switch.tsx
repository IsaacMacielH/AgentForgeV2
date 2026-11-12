// Interruptor de 44 × 24 (tokens.md, 3): los colores cambian en 200 ms (motion.md). Es un botón con el
// rol «switch»: Espacio e Intro lo cambian.
import type { ButtonHTMLAttributes } from "react";

export function Switch({
  checked,
  onChange,
  label,
  className = "",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange" | "role"> & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Sin rótulo visible al lado, su nombre. Con rótulo, `aria-labelledby`. */
  label?: string;
  [data: `data-${string}`]: string | undefined;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`switch relative inline-flex h-6 w-11 shrink-0 cursor-default items-center rounded-full p-0.5 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-primary" : "bg-(--switch-off) enabled:hover:bg-sidebar-secondary"
      } ${className}`}
      {...props}
    >
      <span
        aria-hidden
        className={`switch-thumb block size-5 rounded-full bg-(--switch-thumb) shadow-(--switch-thumb-shadow) ${checked ? "translate-x-5" : "translate-x-0"}`}
      />
    </button>
  );
}
