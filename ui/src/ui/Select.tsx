// Desplegable en píldora de 28 px (inventory.md, 11): enseña la opción elegida con su chevron y abre un menú
// de opciones de radio. Con el teclado, Intro, Espacio o ↓ lo abren.
import { type ReactNode, useRef, useState } from "react";
import { IconChevronDown } from "../icons";
import { Menu, type MenuItem } from "./Menu";
import type { Side } from "./position";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Rótulo que titula esta opción y las siguientes en el menú. */
  heading?: string;
};

export function Select<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  side = "bottom",
  icon,
  testId,
}: {
  /** Su nombre: el valor elegido no basta para saber qué se elige. */
  label: string;
  options: SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  side?: Side;
  icon?: ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = options.find((option) => option.value === value);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ""}`}
        data-testid={testId}
        data-value={value}
        disabled={disabled}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="inline-flex h-7 max-w-full shrink-0 cursor-default items-center gap-1 rounded-full px-2.5 text-base whitespace-nowrap text-secondary-foreground enabled:hover:bg-secondary enabled:hover:text-foreground focus-visible:bg-secondary aria-expanded:bg-secondary aria-expanded:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {(icon ?? current?.icon) && <span className="flex shrink-0">{icon ?? current?.icon}</span>}
        <span className="truncate">{current?.label}</span>
        <IconChevronDown className={`shrink-0 ${side === "top" ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <Menu
          label={label}
          anchorRef={trigger}
          side={side}
          onClose={() => setOpen(false)}
          items={options.flatMap((option) => {
            const item: MenuItem = {
              kind: "radio",
              label: option.label,
              icon: option.icon,
              testId: testId ? `${testId}-${option.value}` : option.value,
              checked: option.value === value,
              onSelect: () => onChange(option.value),
            };
            return option.heading ? [{ kind: "heading", label: option.heading }, item] : [item];
          })}
        />
      )}
    </>
  );
}
