import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Parte } from "./generated/Parte";
import { IncrementalMarkdown } from "./markdown";
import { buildRows, type Row, type ToolPart } from "./rows";
import type { Thread } from "./store";

const Markdown = memo(function Markdown({ text }: { text: string }) {
  const parser = useRef<IncrementalMarkdown | null>(null);
  parser.current ??= new IncrementalMarkdown();
  const html = useMemo(() => parser.current?.render(text) ?? "", [text]);
  return (
    <div
      className="md"
      data-testid="part-text"
      // biome-ignore lint: el renderizador de `markdown.ts` escapa todo el HTML del modelo.
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        // Un enlace no debe sacar a la ventana de la app. Abrirlo fuera llega con el navegador.
        if ((event.target as HTMLElement).closest("a")) event.preventDefault();
      }}
    />
  );
});

function toolIcon(tool: ToolPart): string {
  if (tool.ok === null) return "…";
  return tool.ok ? "✓" : "✕";
}

function ActivityPart({ part }: { part: Parte }) {
  switch (part.tipo) {
    case "tool_call":
      return (
        <details className="py-0.5" data-testid="tool">
          <summary className="cursor-pointer text-[13px] text-ink-soft">
            <span aria-hidden className="mr-2 inline-block w-3 text-ink-faint">
              {toolIcon(part)}
            </span>
            {part.titulo}
          </summary>
          {part.salida && (
            <pre className="mt-1 mb-2 ml-5 max-h-64 overflow-auto rounded-control bg-sidebar p-2 font-mono text-[12.5px] whitespace-pre-wrap break-words text-ink-soft">
              {part.salida}
            </pre>
          )}
        </details>
      );
    case "thinking":
      return (
        <p className="py-0.5 pl-5 text-[13px] whitespace-pre-wrap text-ink-faint">{part.texto}</p>
      );
    case "file_change":
      return <p className="py-0.5 pl-5 text-[13px] text-ink-soft">Cambió {part.ruta}</p>;
    default:
      return null;
  }
}

function Activity({ row }: { row: Extract<Row, { kind: "activity" }> }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        data-testid="activity"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="text-[13px] text-ink-soft hover:text-ink"
      >
        Actividad · {row.summary} <span aria-hidden>{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="mt-1 border-l border-line pl-3" data-testid="activity-detail">
          {row.parts.map((part, index) => (
            // Las partes de un grupo solo crecen por el final.
            // biome-ignore lint: el índice es estable aquí.
            <ActivityPart key={index} part={part} />
          ))}
        </div>
      )}
    </div>
  );
}

const RowView = memo(function RowView({ row }: { row: Row }) {
  switch (row.kind) {
    case "user":
      return (
        <div className="flex justify-end">
          <div
            data-testid="message-user"
            className="max-w-[85%] rounded-card bg-raised px-3.5 py-2 text-[15px] whitespace-pre-wrap break-words"
          >
            {row.text}
          </div>
        </div>
      );
    case "text":
      return <Markdown text={row.text} />;
    case "activity":
      return <Activity row={row} />;
    case "denied":
      return (
        <p data-testid="denied" className="text-[13px] text-attention">
          Sin permiso: {row.tool.titulo}. Las tarjetas para concederlo llegan en H3.
        </p>
      );
    case "notice":
      return (
        <p data-testid="notice" className="text-[13px] text-ink-faint">
          {row.text}
        </p>
      );
    case "error":
      return (
        <p role="alert" data-testid="turn-error" className="text-[13px] text-danger">
          {row.text}
        </p>
      );
    case "question":
      return <p className="text-[15px]">{row.text}</p>;
  }
});

export function Transcript({
  thread,
  running,
  onLoadOlder,
}: {
  thread: Thread | undefined;
  running: boolean;
  onLoadOlder: () => void;
}) {
  const rows = useMemo(() => buildRows(thread?.messages ?? []), [thread?.messages]);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 80,
    getItemKey: (index) => rows[index].key,
    overscan: 5,
  });
  const totalSize = virtualizer.getTotalSize();

  // Sigue el final mientras llega texto. Si el usuario sube, deja de seguir.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  });

  return (
    <div
      ref={scroller}
      data-testid="transcript"
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
        following.current = scrollHeight - scrollTop - clientHeight < 48;
      }}
    >
      <div className="mx-auto max-w-[760px] px-6 pt-6">
        {thread?.hasMore && (
          <div className="pb-4 text-center">
            <button
              type="button"
              data-testid="load-older"
              onClick={onLoadOlder}
              className="text-[13px] text-ink-soft underline"
            >
              Cargar mensajes anteriores
            </button>
          </div>
        )}
        <div className="relative w-full" style={{ height: totalSize }}>
          {virtualizer.getVirtualItems().map((item) => (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full pb-3"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <RowView row={rows[item.index]} />
            </div>
          ))}
        </div>
        {running && (
          <p data-testid="working" className="pb-4 text-[13px] text-ink-faint">
            Trabajando…
          </p>
        )}
      </div>
    </div>
  );
}
