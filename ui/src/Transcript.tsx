import { useVirtualizer } from "@tanstack/react-virtual";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CambioArchivo } from "./generated/CambioArchivo";
import type { Parte } from "./generated/Parte";
import type { Tarea } from "./generated/Tarea";
import {
  IconArrowDown,
  IconCheck,
  IconChevron,
  IconCopy,
  IconDiff,
  IconFile,
  IconFolder,
  IconPaperclip,
  IconShield,
} from "./icons";
import { IncrementalMarkdown } from "./markdown";
import { buildRows, type Row, type ToolPart, type TurnEnd, toolInput } from "./rows";
import type { Thread } from "./store";
import { isFinished, TASK_STATE } from "./tasks";
import { ScrollArea } from "./ui/ScrollArea";
import { ago, exact } from "./when";

/** Una fila plegable o pulsable del transcript: 32 px de alto y un fondo suave al pasar. */
const step = "flex min-h-8 w-full items-center gap-1 rounded-lg px-2 py-1 text-left hover:bg-secondary";
/** Un botón pequeño con borde, como «Revisar». */
const pill =
  "flex shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 text-secondary-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50";

function copy(text: string): Promise<void> {
  return navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("sin portapapeles"));
}

function CopyButton({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={copied ? "Copiado" : label}
      title={label}
      onClick={() => void copy(text).then(() => setCopied(true), () => {})}
      className={`flex size-6 shrink-0 items-center justify-center rounded-md hover:text-secondary-foreground ${
        copied ? "text-success" : "text-muted-foreground"
      }`}
    >
      {copied ? <IconCheck /> : <IconCopy />}
    </button>
  );
}

/** «hace 3 min», que se pone al día solo. */
function When({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time dateTime={new Date(at).toISOString()} title={exact(at)} className="mr-1 px-1 text-sm whitespace-nowrap text-muted-foreground">
      {ago(at, now)}
    </time>
  );
}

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
        const target = event.target as HTMLElement;
        // Un enlace no debe sacar a la ventana de la app. Abrirlo fuera llega con el navegador.
        if (target.closest("a")) event.preventDefault();
        const button = target.closest<HTMLElement>("[data-copy-code]");
        const code = button?.closest(".md-code")?.querySelector("pre")?.textContent;
        if (button && code !== undefined && code !== null) {
          void copy(code).then(
            () => {
              button.dataset.copied = "";
              setTimeout(() => delete button.dataset.copied, 1500);
            },
            () => {},
          );
        }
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

/** Lo que se abre desde el transcript: un archivo en su panel, o el diff del turno. */
export const ChatActionsContext = createContext<{
  openFile: (root: string, path: string) => void;
  review: () => void;
}>({ openFile: () => {}, review: () => {} });

function RootAdded({ row }: { row: Extract<Row, { kind: "root_added" }> }) {
  const { roots, locked, onRemove } = useContext(RootsContext);
  return (
    <p data-testid="root-added" className="flex min-h-8 items-center gap-2 px-2 text-base text-muted-foreground">
      <IconFolder className="shrink-0" />
      <span className="min-w-0 truncate">
        Carpeta añadida: <span className="font-mono text-sm text-secondary-foreground">{row.path}</span>
      </span>
      {roots.includes(row.root) && (
        <button
          type="button"
          data-testid="root-added-remove"
          disabled={locked}
          title={locked ? "Las carpetas se cambian entre turnos" : undefined}
          onClick={() => onRemove(row.root)}
          className={pill}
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
      <p data-testid="delegation" className="px-2 text-base text-muted-foreground">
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
      className="my-1 rounded-xl border border-border px-3 py-2"
    >
      <p className="flex items-center gap-2 text-base">
        <span className="min-w-0 flex-1 truncate font-medium">{titleOf(task.conversacion)}</span>
        {task.rol && (
          <span
            data-testid="delegation-role"
            className="shrink-0 rounded-md bg-secondary px-1.5 text-sm text-secondary-foreground"
          >
            {task.rol}
          </span>
        )}
        <span className="shrink-0 text-muted-foreground">{agentName(task.agente)}</span>
        <span
          data-testid="delegation-state"
          className={`shrink-0 ${task.estado === "fallida" ? "text-error" : task.estado === "en_curso" ? "shimmer" : "text-secondary-foreground"}`}
        >
          {TASK_STATE[task.estado]}
        </span>
      </p>
      {task.worktree && (
        <p className="truncate font-mono text-sm text-muted-foreground" title={task.worktree}>
          Worktree: {task.worktree}
        </p>
      )}
      {task.nota && <p className="text-sm text-muted-foreground">{task.nota}</p>}
      {result && (
        <div className="mt-2 space-y-2">
          <div>
            <p className="text-sm text-muted-foreground">Lo comprobó AgentForge</p>
            <ul data-testid="delegation-facts" className="mt-0.5">
              {result.hechos.map((fact) => (
                <li key={fact} className="text-base break-words">
                  {fact}
                </li>
              ))}
            </ul>
          </div>
          {result.declarado && (
            <div>
              <p className="text-sm text-muted-foreground">Lo dice el worker</p>
              <p data-testid="delegation-declared" className="text-base whitespace-pre-wrap break-words">
                {result.declarado}
              </p>
            </div>
          )}
        </div>
      )}
      <p className="mt-2 flex gap-2 text-base">
        <button type="button" data-testid="delegation-open" onClick={() => onOpen(task.conversacion)} className={pill}>
          Ver su hilo
        </button>
        {!isFinished(task.estado) && (
          <button
            type="button"
            data-testid="delegation-cancel"
            disabled={disabled}
            onClick={() => onCancel(task.id)}
            className={pill}
          >
            Detener
          </button>
        )}
      </p>
    </div>
  );
}

const CHANGE: Record<CambioArchivo, { mark: string; label: string; color: string }> = {
  anadido: { mark: "+", label: "añadido", color: "text-success" },
  modificado: { mark: "~", label: "modificado", color: "text-muted-foreground" },
  eliminado: { mark: "−", label: "borrado", color: "text-error" },
  declarado: { mark: "?", label: "dice el agente", color: "text-muted-foreground" },
};
/** Con pocos archivos, la tarjeta se abre sola. */
const OPEN_UP_TO = 8;

function TurnResult({ row }: { row: Extract<Row, { kind: "result" }> }) {
  const { openFile, review } = useContext(ChatActionsContext);
  const all = row.roots.flatMap((root) => root.archivos);
  const files = all.length + row.outside.length;
  const folders = row.roots.length;
  const count = (change: CambioArchivo) => all.filter((file) => file.cambio === change).length;
  const verified = row.roots.some((root) => root.verificado);
  return (
    <details
      open={files <= OPEN_UP_TO}
      data-testid="turn-result"
      className="group/result my-1 rounded-xl border border-border"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-1 rounded-xl py-2 pr-2 pl-3 select-none hover:bg-secondary [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-secondary-foreground">
            {files === 1 ? "1 archivo cambiado" : `${files} archivos cambiados`}
            {folders > 1 ? ` en ${folders} carpetas` : ""}
          </span>
          {(["anadido", "modificado", "eliminado"] as const).map(
            (change) =>
              count(change) > 0 && (
                <span key={change} className={CHANGE[change].color} title={`${count(change)} ${CHANGE[change].label}`}>
                  {CHANGE[change].mark}
                  {count(change)}
                </span>
              ),
          )}
          <IconChevron className="shrink-0 text-muted-foreground transition-transform group-open/result:rotate-90" />
        </span>
        {verified && (
          <button
            type="button"
            data-testid="result-review"
            onClick={(event) => {
              event.preventDefault();
              review();
            }}
            className={pill}
          >
            <IconDiff className="opacity-70" />
            Revisar
          </button>
        )}
      </summary>
      <div className="border-t border-border px-2 pt-1 pb-2">
        {row.roots.map((root) => (
          <div key={root.raiz} data-testid="result-root" className="mt-1">
            <p className="flex flex-wrap items-center gap-x-2 px-1 text-sm text-muted-foreground">
              <IconFolder className="shrink-0" />
              <span className="min-w-0 truncate font-mono text-secondary-foreground" title={root.ruta}>
                {root.ruta}
              </span>
              <span data-testid="result-verified">{root.verificado ? "verificado con Git" : "sin verificar"}</span>
            </p>
            <ul className="mt-0.5">
              {root.archivos.map((file) => (
                <li key={file.ruta} data-testid="result-file">
                  <button
                    type="button"
                    disabled={file.cambio === "eliminado"}
                    title={file.cambio === "eliminado" ? undefined : "Abrir en el panel de archivos"}
                    onClick={() => openFile(root.raiz, file.ruta)}
                    className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left text-base enabled:hover:bg-secondary"
                  >
                    <span aria-hidden className={`w-3 shrink-0 text-center font-mono ${CHANGE[file.cambio].color}`}>
                      {CHANGE[file.cambio].mark}
                    </span>
                    <span className="min-w-0 font-mono text-sm break-all">{file.ruta}</span>
                    <span className="sr-only">{CHANGE[file.cambio].label}</span>
                  </button>
                </li>
              ))}
            </ul>
            {root.nota && <p className="mt-1 px-1 text-sm text-muted-foreground">{root.nota}</p>}
          </div>
        ))}
        {row.outside.length > 0 && (
          <div data-testid="result-outside" className="mt-2 px-1">
            <p className="text-sm text-muted-foreground">Fuera de las carpetas: lo dice el agente, sin atribuir</p>
            <ul className="mt-1">
              {row.outside.map((path) => (
                <li key={path} className="pl-5 font-mono text-sm break-all">
                  {path}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

/** La salida de una herramienta, como una terminal: arriba qué se hizo, debajo lo que devolvió. */
function ToolOutput({ part }: { part: ToolPart }) {
  const input = toolInput(part);
  return (
    <div className="group/out mt-0.5 overflow-hidden rounded-lg border border-border bg-background">
      <div className="relative flex items-start gap-2 border-b border-border px-3 py-1.5 font-mono text-sm leading-4">
        <span className="shrink-0 text-muted-foreground">{part.herramienta}</span>
        <span className="min-w-0 flex-1 break-all whitespace-pre-wrap">{input}</span>
        <span className="absolute top-[3px] right-[3px] opacity-0 transition-opacity group-hover/out:opacity-100 focus-within:opacity-100">
          <CopyButton text={part.salida ?? ""} label="Copiar la salida" />
        </span>
      </div>
      <pre className="max-h-[300px] overflow-auto px-3 py-2 font-mono text-sm leading-4 whitespace-pre-wrap break-words text-secondary-foreground">
        {part.salida}
      </pre>
    </div>
  );
}

function ActivityPart({ part }: { part: Parte }) {
  const { openFile } = useContext(ChatActionsContext);
  switch (part.tipo) {
    case "tool_call":
      return (
        <details className="group/tool" data-testid="tool">
          <summary
            className={`${step} cursor-pointer list-none text-muted-foreground group-open/tool:bg-secondary [&::-webkit-details-marker]:hidden`}
          >
            <span className={`min-w-0 truncate ${part.ok === null ? "shimmer" : ""}`}>{part.titulo}</span>
            {part.aprobacion === "permitida" && (
              <span title="Lo permitiste" className="ml-0.5 flex shrink-0">
                <IconShield />
                <span className="sr-only">Lo permitiste</span>
              </span>
            )}
            {part.ok === false && <span className="shrink-0 text-error">falló</span>}
            {part.salida && (
              <IconChevron className="ml-0.5 shrink-0 transition-transform group-open/tool:rotate-90 group-hover/tool:text-secondary-foreground" />
            )}
          </summary>
          {part.salida && <ToolOutput part={part} />}
        </details>
      );
    case "thinking":
      return (
        <details className="group/think">
          <summary
            className={`${step} cursor-pointer list-none text-muted-foreground group-open/think:bg-secondary [&::-webkit-details-marker]:hidden`}
          >
            <span>Razonamiento</span>
            <IconChevron className="ml-0.5 shrink-0 transition-transform group-open/think:rotate-90" />
          </summary>
          <p className="px-2 pt-1 pb-2 text-base leading-relaxed whitespace-pre-wrap text-muted-foreground">{part.texto}</p>
        </details>
      );
    case "file_change":
      return (
        <button
          type="button"
          title="Abrir en el panel de archivos"
          onClick={() => openFile(part.raiz, part.ruta)}
          className={`${step} gap-1.5 text-muted-foreground`}
        >
          Tocó
          <IconFile className="shrink-0 text-secondary-foreground" />
          <span className="min-w-0 truncate text-foreground">{part.ruta}</span>
        </button>
      );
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
        className={`group ${step} text-muted-foreground`}
      >
        <span className="inline-block min-w-0 truncate first-letter:uppercase">{row.summary}</span>
        <IconChevron
          className={`shrink-0 transition-transform duration-200 group-hover:text-secondary-foreground ${open ? "rotate-90 text-secondary-foreground" : ""}`}
        />
      </button>
      {open && (
        <div className="flex flex-col gap-0.5 pt-0.5 pl-3" data-testid="activity-detail">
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

/** Bajo cada respuesta: cuándo llegó y copiar su texto. */
function TurnFooter({ end }: { end: TurnEnd }) {
  return (
    <div data-testid="turn-footer" className="flex items-center justify-end gap-0.5 pt-3 pr-1 pb-1">
      <When at={end.at} />
      {end.text && <CopyButton text={end.text} label="Copiar la respuesta" testId="copy-answer" />}
    </div>
  );
}

function UserMessage({ row }: { row: Extract<Row, { kind: "user" }> }) {
  return (
    <div className="group/user flex flex-col items-end gap-1">
      <div
        data-testid="message-user"
        className="max-w-[80%] min-w-0 rounded-nux-xl bg-card px-3 py-2 text-base leading-5 whitespace-pre-wrap break-words shadow-user-bubble"
      >
        {row.text}
        {row.files.length > 0 && (
          <ul aria-label="Archivos adjuntos" className={`flex flex-wrap gap-1.5 ${row.text ? "mt-2" : ""}`}>
            {row.files.map((file, index) => (
              <li
                key={index}
                data-testid="message-attachment"
                data-kind={file.kind}
                className="flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-sm text-secondary-foreground"
              >
                <IconPaperclip className="shrink-0 text-muted-foreground" />
                {file.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex items-center gap-0.5 px-1 opacity-0 transition-opacity group-hover/user:opacity-100 focus-within:opacity-100">
        <When at={row.at} />
        {row.text && <CopyButton text={row.text} label="Copiar el mensaje" />}
      </div>
    </div>
  );
}

const RowView = memo(function RowView({ row }: { row: Row }) {
  switch (row.kind) {
    case "user":
      return <UserMessage row={row} />;
    case "text":
      return (
        <div className="px-2 py-1">
          <Markdown text={row.text} />
        </div>
      );
    case "activity":
      return <Activity row={row} />;
    case "denied":
      return (
        <p data-testid="denied" className="flex min-h-8 items-center gap-1.5 px-2 text-base text-warning">
          <IconShield className="shrink-0" />
          Sin permiso: {row.tool.titulo}.
        </p>
      );
    case "notice":
      return (
        <p data-testid="notice" className="px-2 py-1 text-base text-muted-foreground">
          {row.text}
        </p>
      );
    case "error":
      return (
        <p
          role="alert"
          data-testid="turn-error"
          className="my-1 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-base break-words text-error"
        >
          {row.text}
        </p>
      );
    case "question":
      return <p className="px-2 py-1 text-base leading-relaxed">{row.text}</p>;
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
  const [atEnd, setAtEnd] = useState(true);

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

  const toEnd = () => {
    const element = scroller.current;
    if (!element) return;
    following.current = true;
    setAtEnd(true);
    element.scrollTop = element.scrollHeight;
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ScrollArea
        viewportRef={scroller}
        data-testid="transcript"
        className="min-h-0 flex-1"
        viewportClassName="transcript-fade"
        onScroll={(event) => {
          const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
          following.current = scrollHeight - scrollTop - clientHeight < 48;
          setAtEnd(following.current);
        }}
      >
        <div className="mx-auto max-w-[816px] px-6 pt-6 pb-6">
          {thread?.hasMore && (
            <div className="pb-4 text-center">
              <button type="button" data-testid="load-older" onClick={onLoadOlder} className={`${pill} mx-auto text-base`}>
                Cargar mensajes anteriores
              </button>
            </div>
          )}
          <div className="relative w-full" style={{ height: totalSize }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index];
              // El pie de la última respuesta espera a que termine el turno.
              const end = running && item.index === rows.length - 1 ? undefined : row.end;
              return (
                <div
                  key={item.key}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  className={`absolute top-0 left-0 w-full ${row.kind === "user" && item.index > 0 ? "pt-6" : ""} pb-1`}
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  <RowView row={row} />
                  {end && <TurnFooter end={end} />}
                </div>
              );
            })}
          </div>
          {running && (
            <p data-testid="working" className="flex min-h-8 items-center pl-2 text-base">
              <span className="shimmer">Trabajando</span>
            </p>
          )}
        </div>
      </ScrollArea>
      {!atEnd && (
        <button
          type="button"
          data-testid="to-end"
          aria-label="Ir al final"
          title="Ir al final"
          onClick={toEnd}
          className="absolute bottom-3 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-card-border bg-card text-secondary-foreground shadow-chip hover:text-foreground"
        >
          <IconArrowDown />
        </button>
      )}
    </div>
  );
}
