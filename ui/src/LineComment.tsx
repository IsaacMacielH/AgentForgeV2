// El campo de comentario que aparece bajo las líneas elegidas (fase OC-18; lo reutiliza OC-19). Escribe la
// nota y la entrega: qué se hace con ella (llevarla al compositor) lo decide quien lo muestra.
import { type JSX, useEffect, useRef, useState } from "react";
import type { LineRange } from "./comments";
import { Button } from "./ui/Button";

export function LineComment(props: {
  range: LineRange;
  onSubmit: (note: string) => void;
  onCancel: () => void;
  /** Si se pasa, sale «Citar sin comentar», que entrega el rango sin nota (lo usa el panel de archivos). */
  onQuote?: () => void;
}): JSX.Element {
  const { range, onSubmit, onCancel, onQuote } = props;
  const [note, setNote] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const empty = note.trim() === "";
  const where = range.from === range.to ? `la línea ${range.from}` : `las líneas ${range.from}-${range.to}`;

  // Toma el foco al aparecer y cada vez que cambia el rango elegido.
  useEffect(() => {
    input.current?.focus();
  }, [range.path, range.side, range.from, range.to]);

  const submit = () => {
    if (!empty) onSubmit(note);
  };

  return (
    <div className="flex flex-col gap-2 border-y border-border bg-card px-3 py-2 font-sans" data-testid="line-comment">
      <textarea
        ref={input}
        rows={2}
        aria-label="Comentario"
        data-testid="line-comment-input"
        value={note}
        placeholder={`Comenta ${where}`}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        className="block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder hover:border-glass-border"
      />
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
        {onQuote && (
          <Button variant="ghost" data-testid="line-quote" onClick={onQuote}>
            Citar sin comentar
          </Button>
        )}
        <Button variant="primary" data-testid="line-comment-add" disabled={empty} onClick={submit}>
          Añadir al mensaje
        </Button>
      </div>
    </div>
  );
}
