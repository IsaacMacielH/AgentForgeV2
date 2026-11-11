// Campo con rótulo, ayuda y error, y la entrada de texto en píldora de 28 px (tokens.md, 4: campos en
// píldora). El rótulo y los textos quedan unidos a la entrada con `aria-describedby`.
import { cloneElement, type InputHTMLAttributes, type ReactElement, useId } from "react";

export const inputClass =
  "h-7 w-full min-w-0 rounded-full border border-card-border bg-onyx-well px-3 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-error";

export function TextInput({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { [data: `data-${string}`]: string | undefined }) {
  return <input type="text" className={`${inputClass} ${className}`} {...props} />;
}

type Describable = { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean };

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactElement<Describable>;
}) {
  const id = useId();
  const inputId = children.props.id ?? `${id}-input`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const described = [children.props["aria-describedby"], hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-base text-foreground">
        {label}
      </label>
      {cloneElement(children, { id: inputId, "aria-describedby": described, "aria-invalid": error ? true : undefined })}
      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </div>
  );
}
