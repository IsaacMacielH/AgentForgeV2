// Un archivo del diff (fase OC-18): cabecera fija que lo pliega, y sus líneas en una rejilla de cuatro columnas
// (número antiguo, número nuevo, signo y texto). Con `commentable`, el número de cada línea es un botón que
// elige un rango (con Mayús lo extiende) y bajo él se escribe un comentario que va al compositor. Lo reutilizan
// el panel de Git y el recorrido de cambios.
import { Fragment, type JSX, useMemo, useState } from "react";
import { formatComment, type LineRange, pickLine } from "./comments";
import { insertIntoComposer } from "./composerBus";
import type { DiffFile, DiffLine } from "./diff";
import { IconChevron } from "./icons";
import { LineComment } from "./LineComment";
import { Button } from "./ui/Button";
import { useToast } from "./ui/Toast";

/** Un archivo con más líneas que estas empieza plegado. */
const FOLD_LINES = 400;

/** Las mismas clases que daba el parche en texto plano a cada tipo de línea. */
const KIND_CLASS: Record<DiffLine["kind"], string> = {
  add: "text-success",
  del: "text-error",
  ctx: "text-secondary-foreground",
};

const SIGN: Record<DiffLine["kind"], string> = { add: "+", del: "-", ctx: " " };

/** De qué numeración es el número que se pulsa en esta línea: la de antes solo en las borradas. */
function sideOf(line: DiffLine): "old" | "new" {
  return line.kind === "del" ? "old" : "new";
}

function numberOn(line: DiffLine, side: "old" | "new"): number | null {
  return side === "old" ? line.oldLine : line.newLine;
}

function inRange(line: DiffLine, range: LineRange | null): boolean {
  if (!range) return false;
  const number = numberOn(line, range.side);
  return number !== null && number >= range.from && number <= range.to;
}

function statusText(file: DiffFile): string | null {
  if (file.status === "added") return "nuevo";
  if (file.status === "deleted") return "borrado";
  if (file.status === "renamed") return file.oldPath ? `renombrado desde ${file.oldPath}` : "renombrado";
  return null;
}

const numberCell = "px-2 text-right text-muted-foreground tabular-nums select-none";

export function DiffFileView(props: {
  file: DiffFile;
  /** Si los números de línea se pueden pulsar para comentar. */
  commentable: boolean;
  /** La conversación a cuyo compositor van los comentarios. */
  conversation: string;
}): JSX.Element {
  const { file, commentable, conversation } = props;
  const toast = useToast();
  const total = useMemo(() => file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0), [file]);
  const [open, setOpen] = useState(total <= FOLD_LINES);
  const [range, setRange] = useState<LineRange | null>(null);
  const status = statusText(file);

  // Las líneas del rango, en orden, y la última, bajo la que va el campo de comentario.
  const chosen = useMemo(() => {
    const lines: DiffLine[] = [];
    for (const hunk of file.hunks) for (const line of hunk.lines) if (inRange(line, range)) lines.push(line);
    return lines;
  }, [file, range]);
  const last = chosen.at(-1) ?? null;

  const submit = (note: string) => {
    if (!range) return;
    insertIntoComposer({
      conversation,
      text: formatComment(
        range,
        chosen.map((line) => line.text),
        note,
      ),
    });
    setRange(null);
    toast({ title: "Comentario añadido al mensaje" });
  };

  return (
    <section data-testid="diff-file" data-path={file.path} className="rounded-lg border border-border bg-card">
      <button
        type="button"
        aria-expanded={open}
        data-testid="diff-file-toggle"
        onClick={() => setOpen(!open)}
        className="sticky top-0 z-10 flex min-h-8 w-full min-w-0 items-center gap-2 rounded-t-lg border-b border-border bg-card px-2 text-left text-sm"
      >
        <IconChevron
          className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
        />
        <span className="min-w-0 truncate font-mono text-foreground">{file.path}</span>
        {status && <span className="min-w-0 shrink truncate text-muted-foreground">{status}</span>}
        <span className="ml-auto shrink-0 font-mono tabular-nums">
          <span className="text-success">+{file.added}</span> <span className="text-error">−{file.removed}</span>
        </span>
      </button>
      {file.binary ? (
        <p className="px-3 py-2 text-sm text-muted-foreground">Archivo binario</p>
      ) : !open ? (
        total > FOLD_LINES && (
          <div className="px-1.5 py-1.5">
            <Button variant="ghost" data-testid="diff-file-show" onClick={() => setOpen(true)}>
              Mostrar {total} líneas
            </Button>
          </div>
        )
      ) : (
        // Las líneas largas se desplazan en horizontal dentro del archivo; el campo de comentario se queda a
        // la vista con el ancho de esta zona (`100cqw`).
        <div className="@container overflow-x-auto rounded-b-lg">
          <div className="grid w-max min-w-full grid-cols-[auto_auto_auto_1fr] py-1 font-mono text-sm leading-[1.5]">
            {file.hunks.map((hunk, hunkIndex) => (
              // biome-ignore lint: los bloques de un parche no cambian de sitio.
              <div key={hunkIndex} className="col-span-full grid grid-cols-subgrid">
                <div className="col-span-full px-2 text-warning select-none">{hunk.header}</div>
                {hunk.lines.map((line, lineIndex) => {
                  const side = sideOf(line);
                  const number = numberOn(line, side);
                  const picked = inRange(line, range);
                  return (
                    // biome-ignore lint: las líneas de un parche no cambian de sitio.
                    <Fragment key={lineIndex}>
                      <div
                        data-testid="diff-line"
                        data-picked={picked || undefined}
                        className={`col-span-full grid grid-cols-subgrid ${KIND_CLASS[line.kind]} ${picked ? "bg-secondary" : ""}`}
                      >
                        <LineNumber
                          value={line.oldLine}
                          clickable={commentable && side === "old"}
                          onPick={(shift) => number !== null && setRange(pickLine(range, file.path, side, number, shift))}
                        />
                        <LineNumber
                          value={line.newLine}
                          clickable={commentable && side === "new"}
                          onPick={(shift) => number !== null && setRange(pickLine(range, file.path, side, number, shift))}
                        />
                        <span aria-hidden className="pr-1 select-none">
                          {SIGN[line.kind]}
                        </span>
                        <span className="pr-3 whitespace-pre">{line.text || " "}</span>
                      </div>
                      {commentable && range && line === last && (
                        <div className="col-span-full">
                          <div className="sticky left-0 w-[100cqw]">
                            <LineComment range={range} onSubmit={submit} onCancel={() => setRange(null)} />
                          </div>
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function LineNumber({
  value,
  clickable,
  onPick,
}: {
  value: number | null;
  clickable: boolean;
  onPick: (shift: boolean) => void;
}) {
  if (value === null) return <span className={numberCell} />;
  if (!clickable) return <span className={numberCell}>{value}</span>;
  return (
    <button
      type="button"
      data-testid="diff-line-number"
      aria-label={`Comentar la línea ${value}`}
      // Con Mayús, el clic no debe extender también la selección de texto.
      onMouseDown={(event) => {
        if (event.shiftKey) event.preventDefault();
      }}
      onClick={(event) => onPick(event.shiftKey)}
      className={`${numberCell} cursor-default hover:text-foreground`}
    >
      {value}
    </button>
  );
}
