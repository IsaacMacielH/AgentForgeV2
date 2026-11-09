import { useVirtualizer } from "@tanstack/react-virtual";
import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CambioArchivo } from "./generated/CambioArchivo";
import type { Parte } from "./generated/Parte";
import type { Tarea } from "./generated/Tarea";
import { IncrementalMarkdown } from "./markdown";
import { buildRows, type Row, type ToolPart } from "./rows";
import type { Thread } from "./store";
import { isFinished, TASK_STATE } from "./tasks";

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

/** Lo que hace falta para quitar una carpeta desde su línea. */
export const RootsContext = createContext<{
  roots: string[];
  locked: boolean;
  onRemove: (root: string) => void;
}>({ roots: [], locked: true, onRemove: () => {} });

function RootAdded({ row }: { row: Extract<Row, { kind: "root_added" }> }) {
  const { roots, locked, onRemove } = useContext(RootsContext);
  return (
    <p data-testid="root-added" className="flex items-center gap-2 text-[13px] text-ink-faint">
      <span className="min-w-0 truncate">
        Carpeta añadida: <span className="font-mono text-[12.5px]">{row.path}</span>
      </span>
      {roots.includes(row.root) && (
        <button
          type="button"
          data-testid="root-added-remove"
          disabled={locked}
          title={locked ? "Las carpetas se cambian entre turnos" : undefined}
          onClick={() => onRemove(row.root)}
          className="shrink-0 text-ink-soft underline hover:text-ink disabled:opacity-50"
        >
          Quitar
        </button>
      )}
    </p>
  );
}

/** Las tareas, para las tarjetas de delegación. */
export const TasksContext = createContext<{
  tasks: Tarea[];
  titleOf: (conversation: string) => string;
  agentName: (agent: string) => string;
  disabled: boolean;
  onOpen: (conversation: string) => void;
  onCancel: (task: string) => void;
}>({
  tasks: [],
  titleOf: () => "",
  agentName: (agent) => agent,
  disabled: true,
  onOpen: () => {},
  onCancel: () => {},
});

function Delegation({ row }: { row: Extract<Row, { kind: "delegation" }> }) {
  const { tasks, titleOf, agentName, disabled, onOpen, onCancel } = useContext(TasksContext);
  const task = tasks.find((candidate) => candidate.id === row.task);
  if (!task) {
    return (
      <p data-testid="delegation" className="text-[13px] text-ink-faint">
        Tarea delegada
      </p>
    );
  }
  const result = task.resultado;
  return (
    <div
      data-testid="delegation"
      data-task={task.id}
      data-state={task.estado}
      className="rounded-card border border-line bg-surface px-3 py-2"
    >
      <p className="flex items-center gap-2 text-[13px]">
        <span className="min-w-0 flex-1 truncate font-medium">{titleOf(task.conversacion)}</span>
        {task.rol && (
          <span
            data-testid="delegation-role"
            className="shrink-0 rounded-control border border-line px-1.5 text-[12px] text-ink-soft"
          >
            {task.rol}
          </span>
        )}
        <span className="shrink-0 text-ink-faint">{agentName(task.agente)}</span>
        <span
          data-testid="delegation-state"
          className={`shrink-0 ${task.estado === "fallida" ? "text-danger" : "text-ink-soft"}`}
        >
          {TASK_STATE[task.estado]}
        </span>
      </p>
      {task.worktree && (
        <p className="truncate font-mono text-[12px] text-ink-faint" title={task.worktree}>
          Worktree: {task.worktree}
        </p>
      )}
      {task.nota && <p className="text-[12px] text-ink-faint">{task.nota}</p>}
      {result && (
        <div className="mt-2 space-y-2">
          <div>
            <p className="text-[12px] text-ink-soft">Lo comprobó AgentForge</p>
            <ul data-testid="delegation-facts" className="mt-0.5">
              {result.hechos.map((fact) => (
                <li key={fact} className="text-[13px] break-words">
                  {fact}
                </li>
              ))}
            </ul>
          </div>
          {result.declarado && (
            <div>
              <p className="text-[12px] text-ink-soft">Lo dice el worker</p>
              <p data-testid="delegation-declared" className="text-[13px] whitespace-pre-wrap break-words">
                {result.declarado}
              </p>
            </div>
          )}
        </div>
      )}
      <p className="mt-2 flex gap-3 text-[13px]">
        <button
          type="button"
          data-testid="delegation-open"
          onClick={() => onOpen(task.conversacion)}
          className="text-ink-soft underline hover:text-ink"
        >
          Ver su hilo
        </button>
        {!isFinished(task.estado) && (
          <button
            type="button"
            data-testid="delegation-cancel"
            disabled={disabled}
            onClick={() => onCancel(task.id)}
            className="text-ink-soft underline hover:text-ink disabled:opacity-50"
          >
            Detener
          </button>
        )}
      </p>
    </div>
  );
}

const CHANGE: Record<CambioArchivo, { mark: string; label: string }> = {
  anadido: { mark: "+", label: "añadido" },
  modificado: { mark: "~", label: "modificado" },
  eliminado: { mark: "−", label: "borrado" },
  declarado: { mark: "?", label: "dice el agente" },
};
/** Con pocos archivos, la tarjeta se abre sola. */
const OPEN_UP_TO = 8;

function TurnResult({ row }: { row: Extract<Row, { kind: "result" }> }) {
  const files = row.roots.reduce((total, root) => total + root.archivos.length, 0) + row.outside.length;
  const folders = row.roots.length;
  return (
    <details
      open={files <= OPEN_UP_TO}
      data-testid="turn-result"
      className="rounded-card border border-line bg-surface px-3 py-2"
    >
      <summary className="cursor-pointer text-[13px] font-medium">
        {files === 1 ? "1 archivo cambiado" : `${files} archivos cambiados`}
        {folders > 1 ? ` en ${folders} carpetas` : ""}
      </summary>
      {row.roots.map((root) => (
        <div key={root.raiz} data-testid="result-root" className="mt-2">
          <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink-soft">
            <span className="min-w-0 truncate font-mono" title={root.ruta}>
              {root.ruta}
            </span>
            <span data-testid="result-verified" className="text-ink-faint">
              {root.verificado ? "verificado con Git" : "sin verificar"}
            </span>
          </p>
          <ul className="mt-1">
            {root.archivos.map((file) => (
              <li key={file.ruta} data-testid="result-file" className="flex gap-2 text-[13px]">
                <span aria-hidden className="w-3 shrink-0 text-center font-mono text-ink-faint">
                  {CHANGE[file.cambio].mark}
                </span>
                <span className="min-w-0 font-mono text-[12.5px] break-all">{file.ruta}</span>
                <span className="sr-only">{CHANGE[file.cambio].label}</span>
              </li>
            ))}
          </ul>
          {root.nota && <p className="mt-1 text-[12px] text-ink-faint">{root.nota}</p>}
        </div>
      ))}
      {row.outside.length > 0 && (
        <div data-testid="result-outside" className="mt-2">
          <p className="text-[12px] text-ink-soft">Fuera de las carpetas: lo dice el agente, sin atribuir</p>
          <ul className="mt-1">
            {row.outside.map((path) => (
              <li key={path} className="pl-5 font-mono text-[12.5px] break-all">
                {path}
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}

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
      return <p className="py-0.5 pl-5 text-[13px] text-ink-soft">Tocó {part.ruta}</p>;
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
            {row.files.length > 0 && (
              <ul aria-label="Archivos adjuntos" className={`flex flex-wrap gap-1.5 ${row.text ? "mt-1.5" : ""}`}>
                {row.files.map((file, index) => (
                  <li
                    key={index}
                    data-testid="message-attachment"
                    data-kind={file.kind}
                    className="rounded-control border border-line px-2 py-0.5 text-xs text-ink-soft"
                  >
                    <span aria-hidden>📎 </span>
                    {file.name}
                  </li>
                ))}
              </ul>
            )}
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
          Sin permiso: {row.tool.titulo}.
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
    case "root_added":
      return <RootAdded row={row} />;
    case "result":
      return <TurnResult row={row} />;
    case "delegation":
      return <Delegation row={row} />;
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
