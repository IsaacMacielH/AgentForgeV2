// Grupo segmentado (inventory.md, 11; tokens.md, 6): píldora hundida en --onyx-well con su sombra interior,
// y la opción elegida en relieve. Es un grupo de radio: las flechas mueven y eligen, Tab entra por la elegida.
import { type ReactNode, useRef } from "react";
import { moveIndex } from "./keys";

export type SegmentedOption<T extends string> = { value: T; label: string; icon?: ReactNode; disabled?: boolean };

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  testId,
  optionTestId = testId,
}: {
  label: string;
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  testId?: string;
  /** Prefijo del `data-testid` de cada opción; por defecto, el del grupo. */
  optionTestId?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.findIndex((option) => option.value === value);
  const off = options.map((option) => disabled || option.disabled === true);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const next = moveIndex(off, current, event.key, "horizontal") ?? moveIndex(off, current, event.key, "vertical");
    if (next === null) return;
    event.preventDefault();
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    buttons.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      data-testid={testId}
      onKeyDown={onKeyDown}
      className={`inline-flex items-center gap-0.5 rounded-full bg-onyx-well p-0.5 shadow-segmented ${disabled ? "opacity-50" : ""}`}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={off[index]}
            tabIndex={checked || (current < 0 && index === 0) ? 0 : -1}
            data-testid={optionTestId ? `${optionTestId}-${option.value}` : undefined}
            onClick={() => onChange(option.value)}
            className={`inline-flex h-6 cursor-default items-center gap-1.5 rounded-full px-3 text-base whitespace-nowrap disabled:cursor-not-allowed ${
              checked
                ? "bg-onyx-selected text-foreground shadow-row-selected"
                : "text-secondary-foreground enabled:hover:text-foreground"
            } ${disabled ? "" : "disabled:opacity-50"}`}
          >
            {option.icon && <span className="flex shrink-0">{option.icon}</span>}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
