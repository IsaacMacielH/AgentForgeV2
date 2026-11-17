import { useVirtualizer } from "@tanstack/react-virtual";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { anthillAnchor, toolLabel } from "./anthill";
import type { CambioArchivo } from "./generated/CambioArchivo";
import type { Parte } from "./generated/Parte";
import type { Tarea } from "./generated/Tarea";
import {
  IconAnthill,
  IconArrowDown,
  IconCheck,
  IconChevron,
  IconCopy,
  IconDiff,
  IconFile,
  IconFolder,
  IconForkRight,
  IconPaperclip,
  IconShield,
  IconStop,
  IconVolumeUp,
} from "./icons";
import { IncrementalMarkdown } from "./markdown";
import { renderMermaid } from "./mermaid";
import { buildRows, type Row, type ToolPart, type TurnEnd, toolInput } from "./rows";
import { speak, stopSpeaking, useSpeaking } from "./speech";
import { useSteps } from "./prefs";
import type { Thread } from "./store";
import { isFinished, TASK_STATE } from "./tasks";
import { onThemeChange } from "./theme/theme";
import { currentTurn, foldTurns, type ShownRow, turnKeys, type WorkedRow } from "./turns";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { ScrollArea } from "./ui/ScrollArea";
import { useToast } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";
import { ago, exact } from "./when";

/** Una fila plegable o pulsable del transcript: 32 px de alto y un fondo suave al pasar. */
const step = "flex min-h-8 w-full items-center gap-1 rounded-lg px-2 py-1 text-left hover:bg-secondary";

/**
 * Cuándo terminó cada turno que se vio acabar con la ventana abierta (por su mensaje del usuario): el
 * núcleo guarda cuándo empieza cada mensaje y no cuándo acaba, así que «Trabajó durante…» solo sabe estos.
 */
const turnEnds = new Map<string, number>();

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
    <IconButton
      data-testid={testId}
      label={copied ? "Copiado" : label}
      size={24}
      tone="muted"
      onClick={() => void copy(text).then(() => setCopied(true), () => {})}
      className={copied ? "text-success!" : ""}
    >
      {copied ? <IconCheck /> : <IconCopy />}
    </IconButton>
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
    <Tooltip content={exact(at)}>
      <time dateTime={new Date(at).toISOString()} className="mr-1 px-1 text-sm whitespace-nowrap text-muted-foreground">
        {ago(at, now)}
      </time>
    </Tooltip>
  );
}

let mermaidIdCounter = 0;

const Markdown = memo(function Markdown({ text, running = false }: { text: string; running?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const parser = useRef<IncrementalMarkdown | null>(null);
  parser.current ??= new IncrementalMarkdown();
  const html = useMemo(() => parser.current?.render(text) ?? "", [text]);
  const [themeSeq, setThemeSeq] = useState(0);

  useEffect(() => {
    return onThemeChange(() => {
      setThemeSeq((s) => s + 1);
    });
  }, []);

  useEffect(() => {
    if (running) return;
    const container = containerRef.current;
    if (!container) return;
    let active = true;

    const allBlocks = Array.from(container.querySelectorAll<HTMLElement>(".mermaid-block[data-mermaid]")).slice(0, 10);

    for (const block of allBlocks) {
      if (block.dataset.drawn === "true") {
        const code = block.getAttribute("data-mermaid");
        if (!code) continue;
        const id = `mermaid-${++mermaidIdCounter}`;
        renderMermaid(code, id)
          .then((svg) => {
            if (!active || !block.isConnected) return;
            const svgDiv = block.querySelector<HTMLElement>("[data-mermaid-svg]");
            if (svgDiv) {
              svgDiv.innerHTML = svg;
            }
          })
          .catch(() => {});
      } else if (!block.hasAttribute("data-drawn")) {
        const pre = block.querySelector("pre");
        const originalPre = pre ? (pre.cloneNode(true) as HTMLPreElement) : null;
        const code = block.getAttribute("data-mermaid") || pre?.textContent || "";
        const id = `mermaid-${++mermaidIdCounter}`;

        renderMermaid(code, id)
          .then((svg) => {
            if (!active || !block.isConnected) return;
            block.innerHTML = "";
            block.dataset.drawn = "true";

            const svgDiv = document.createElement("div");
            svgDiv.className = "overflow-x-auto";
            svgDiv.setAttribute("data-mermaid-svg", "");
            svgDiv.innerHTML = svg;
            block.appendChild(svgDiv);

            if (originalPre) {
              originalPre.style.display = "none";
              block.appendChild(originalPre);
            }

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "mt-1 cursor-pointer text-sm text-muted-foreground hover:text-foreground";
            btn.textContent = "Ver código";
            let showingCode = false;
            btn.onclick = () => {
              showingCode = !showingCode;
              if (showingCode) {
                svgDiv.style.display = "none";
                if (originalPre) originalPre.style.display = "";
                btn.textContent = "Ver diagrama";
              } else {
                svgDiv.style.display = "";
                if (originalPre) originalPre.style.display = "none";
                btn.textContent = "Ver código";
              }
            };
            block.appendChild(btn);
          })
          .catch(() => {
            if (!active || !block.isConnected) return;
            block.dataset.drawn = "error";
            const err = document.createElement("p");
            err.className = "mt-1 text-sm text-muted-foreground";
            err.textContent = "No se pudo dibujar el diagrama.";
            block.appendChild(err);
          });
      }
    }

    return () => {
      active = false;
    };
  }, [html, running, themeSeq]);

  return (
    <div
      ref={containerRef}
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
        <Button
          variant="ghost"
          data-testid="root-added-remove"
          disabled={locked}
          aria-description={locked ? "Las carpetas se cambian entre turnos" : undefined}
          onClick={() => onRemove(row.root)}
        >
          Quitar
        </Button>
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
      <p className="mt-1 -ml-2.5 flex gap-1 text-base">
        <Button variant="ghost" data-testid="delegation-open" onClick={() => onOpen(task.conversacion)}>
          Ver su hilo
        </Button>
        {!isFinished(task.estado) && (
          <Button variant="ghost" data-testid="delegation-cancel" disabled={disabled} onClick={() => onCancel(task.id)}>
            Detener
          </Button>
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

function TurnResult({
  row,
  isLastTurn,
  onAskReview,
}: {
  row: Extract<Row, { kind: "result" }>;
  isLastTurn?: boolean;
  onAskReview?: () => void;
}) {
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
          <IconChevron className="chevron shrink-0 text-muted-foreground group-open/result:rotate-90" />
        </span>
        <span className="flex items-center gap-1">
          {verified && (
            <Button
              variant="ghost"
              data-testid="result-review"
              icon={<IconDiff />}
              onClick={(event) => {
                event.preventDefault();
                review();
              }}
            >
              Revisar
            </Button>
          )}
          {isLastTurn && verified && onAskReview && (
            <Button
              variant="ghost"
              data-testid="review-ask"
              onClick={(event) => {
                event.preventDefault();
                onAskReview();
              }}
            >
              Pedir revisión
            </Button>
          )}
        </span>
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
                    aria-description={file.cambio === "eliminado" ? undefined : "Abrir en el panel de archivos"}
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

/**
 * Una llamada de Anthill, siempre a la vista: dice lo que hizo el coordinador con el enjambre. Al
 * desplegarla se ven su entrada y su salida, como las de cualquier herramienta.
 */
function AnthillCall({ part }: { part: ToolPart }) {
  const label = toolLabel(part.herramienta, part.entrada, part.salida);
  const rejected = label.endsWith("(rechazado)");
  return (
    <details className="group/tool" data-testid="anthill-call">
      <summary
        className={`${step} cursor-pointer list-none text-muted-foreground group-open/tool:bg-secondary [&::-webkit-details-marker]:hidden`}
      >
        <IconAnthill className="shrink-0" />
        <span className={`min-w-0 truncate ${part.ok === null ? "shimmer" : ""}`}>{label}</span>
        {part.ok === false && !rejected && <span className="shrink-0 text-error">falló</span>}
        <IconChevron className="chevron ml-0.5 shrink-0 group-open/tool:rotate-90 group-hover/tool:text-secondary-foreground" />
      </summary>
      <div className="mt-0.5 overflow-hidden rounded-lg border border-border bg-background">
        <div className="flex items-start gap-2 border-b border-border px-3 py-1.5 font-mono text-sm leading-4">
          <span className="shrink-0 text-muted-foreground">{part.herramienta}</span>
          <span className="min-w-0 flex-1 break-all whitespace-pre-wrap">{part.entrada}</span>
        </div>
        {part.salida && (
          <pre className="max-h-[300px] overflow-auto px-3 py-2 font-mono text-sm leading-4 whitespace-pre-wrap break-words text-secondary-foreground">
            {part.salida}
          </pre>
        )}
      </div>
    </details>
  );
}

/** Bajo el último mensaje del coordinador con una llamada de Anthill: el panel y cuántos workers trabajan. */
function AnthillFooter({ anthill }: { anthill: AnthillThread }) {
  return (
    <div className="flex flex-col items-start gap-1 px-2 pt-1 pb-1">
      {anthill.onOpen && (
        <Button data-testid="open-anthill" icon={<IconAnthill />} onClick={anthill.onOpen}>
          Abrir Anthill
        </Button>
      )}
      {anthill.running && (
        <p data-testid="anthill-running" role="status" className="text-base text-muted-foreground">
          {anthill.running}
        </p>
      )}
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
              <span className="ml-0.5 flex shrink-0">
                <IconShield aria-hidden={false} role="img" aria-label="Lo permitiste" />
              </span>
            )}
            {part.ok === false && <span className="shrink-0 text-error">falló</span>}
            {part.salida && (
              <IconChevron className="chevron ml-0.5 shrink-0 group-open/tool:rotate-90 group-hover/tool:text-secondary-foreground" />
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
            <IconChevron className="chevron ml-0.5 shrink-0 group-open/think:rotate-90" />
          </summary>
          <p className="px-2 pt-1 pb-2 text-base leading-relaxed whitespace-pre-wrap text-muted-foreground">{part.texto}</p>
        </details>
      );
    case "file_change":
      return (
        <button
          type="button"
          aria-description="Abrir en el panel de archivos"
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
          className={`chevron shrink-0 group-hover:text-secondary-foreground ${open ? "rotate-90 text-secondary-foreground" : ""}`}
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

/** «Trabajó durante 24 s»: pliega y despliega la actividad de un turno terminado (54-worked-for-expanded.png). */
function Worked({ row, onToggle }: { row: WorkedRow; onToggle: (turn: string) => void }) {
  return (
    <button
      type="button"
      data-testid="worked"
      aria-expanded={row.open}
      onClick={() => onToggle(row.turn)}
      className={`group ${step} text-muted-foreground`}
    >
      <span className="min-w-0 truncate">{row.label}</span>
      <IconChevron
        className={`chevron shrink-0 group-hover:text-secondary-foreground ${row.open ? "rotate-90 text-secondary-foreground" : ""}`}
      />
    </button>
  );
}

function SpeechButton({ id, text }: { id: string; text: string }) {
  const speaking = useSpeaking();
  const toast = useToast();
  const on = speaking === id;
  return (
    <IconButton
      data-testid="speak-answer"
      label={on ? "Detener la lectura" : "Leer en voz alta"}
      size={24}
      tone="muted"
      onClick={() => {
        if (on) {
          stopSpeaking();
          return;
        }
        const result = speak(id, text);
        if (result === "sin-voces") toast({ title: "Windows no tiene voces instaladas: añádelas en Configuración → Hora e idioma → Voz." });
        if (result === "recortado") toast({ title: "La respuesta es muy larga: se lee el principio." });
      }}
    >
      {on ? <IconStop /> : <IconVolumeUp />}
    </IconButton>
  );
}

/** Bajo cada respuesta: cuándo llegó y copiar su texto. Aparece al pasar el ratón por el turno o con el foco. */
function TurnFooter({
  id,
  end,
  shown,
  messageId,
  canFork = true,
  onFork,
}: {
  id: string;
  end: TurnEnd;
  shown: boolean;
  messageId?: string;
  canFork?: boolean;
  onFork?: (id: string) => void;
}) {
  return (
    <div
      data-testid="turn-footer"
      data-shown={shown || undefined}
      className={`flex items-center justify-end gap-0.5 pt-3 pr-1 pb-1 focus-within:opacity-100 ${shown ? "" : "opacity-0"}`}
    >
      <When at={end.at} />
      {end.text && <SpeechButton id={id} text={end.text} />}
      {end.text && <CopyButton text={end.text} label="Copiar la respuesta" testId="copy-answer" />}
      {end.text && canFork && onFork && messageId && (
        <IconButton
          size={24}
          label="Seguir en otra conversación desde aquí"
          data-testid="fork-here"
          tone="muted"
          onClick={() => onFork(messageId)}
        >
          <IconForkRight />
        </IconButton>
      )}
    </div>
  );
}

function UserMessage({
  row,
  canFork = true,
  onFork,
}: {
  row: Extract<Row, { kind: "user" }>;
  canFork?: boolean;
  onFork?: (id: string) => void;
}) {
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
        {canFork && onFork && (
          <IconButton
            size={24}
            label="Seguir en otra conversación desde aquí"
            data-testid="fork-here"
            tone="muted"
            onClick={() => onFork(row.messageId)}
          >
            <IconForkRight />
          </IconButton>
        )}
      </div>
    </div>
  );
}

const RowView = memo(function RowView({
  row,
  running = false,
  isLastTurn = false,
  onAskReview,
  onFork,
}: {
  row: Row;
  running?: boolean;
  isLastTurn?: boolean;
  onAskReview?: () => void;
  onFork?: (messageId: string) => void;
}) {
  switch (row.kind) {
    case "user":
      return <UserMessage row={row} canFork={!running} onFork={onFork} />;
    case "text":
      return (
        <div className="px-2 py-1">
          <Markdown text={row.text} running={running} />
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
      return <TurnResult row={row} isLastTurn={isLastTurn} onAskReview={onAskReview} />;
    case "delegation":
      return <Delegation row={row} />;
    case "anthill":
      return <AnthillCall part={row.tool} />;
  }
});


/** Los puntos de la izquierda, uno por turno (inventory.md, 7): el del turno a la vista, más claro. */
function TurnNavigator({
  turns,
  current,
  onGo,
}: {
  turns: { key: string; text: string }[];
  current: string | null;
  onGo: (turn: string) => void;
}) {
  return (
    <nav
      aria-label="Turnos"
      data-testid="turn-navigator"
      className="absolute top-1/2 left-1.5 z-10 flex max-h-[60%] -translate-y-1/2 flex-col overflow-y-auto [scrollbar-width:none]"
    >
      {turns.map((turn, index) => {
        const here = turn.key === current;
        const label = turn.text.trim() || "Mensaje con adjuntos";
        return (
          <Tooltip key={turn.key} side="right" content={label.length > 60 ? `${label.slice(0, 60)}…` : label}>
            <button
              type="button"
              data-testid="turn-dot"
              aria-label={`Turno ${index + 1}`}
              aria-current={here || undefined}
              onClick={() => onGo(turn.key)}
              className="group/dot flex h-3 w-3.5 shrink-0 cursor-default items-center justify-center rounded-full"
            >
              {/* ~estimado: el punto apagado es --muted-foreground al 25 %; el de la referencia mide #232325. */}
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${
                  here ? "bg-muted-foreground" : "bg-muted-foreground/25 group-hover/dot:bg-muted-foreground/60"
                }`}
              />
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );
}

/** Lo que el hilo del coordinador dice de su hormiguero: cuántos workers trabajan y cómo abrir el panel. */
export type AnthillThread = {
  /** «2 workers trabajando», o `null` si no trabaja ninguno. */
  running: string | null;
  /** Abre el panel de Anthill, o lo enfoca si ya está abierto. Sin valor, no hay botón. */
  onOpen?: () => void;
};

export function Transcript({
  thread,
  running,
  resumen,
  onLoadOlder,
  onAskReview,
  onFork,
  forkOriginInfo,
  onOpenConversation,
  anthill,
}: {
  thread: Thread | undefined;
  running: boolean;
  resumen?: string | null;
  onLoadOlder: () => void;
  onAskReview?: () => void;
  onFork?: (messageId: string) => void;
  forkOriginInfo?: { id: string; title: string } | { missing: true } | null;
  onOpenConversation?: (id: string) => void;
  /** Solo en el hilo de un coordinador. */
  anthill?: AnthillThread;
}) {
  const rows = useMemo(() => buildRows(thread?.messages ?? []), [thread?.messages]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [ended, setEnded] = useState(0);
  const steps = useSteps();
  const shown: ShownRow[] = useMemo(
    () => foldTurns(rows, { open, running, ends: turnEnds, expandAll: steps === "expanded" }),
    // biome-ignore lint: `turnEnds` es un registro del módulo; `ended` avisa de que cambió.
    [rows, open, running, ended, steps],
  );
  /** Los turnos con «Trabajó…»: su actividad desplegada entra 12 px, como un nivel más. */
  const folded = useMemo(
    () => new Set(shown.flatMap((row) => (row.kind === "worked" ? [row.turn] : []))),
    [shown],
  );
  const turnOf = useMemo(() => {
    const map = new Map<string, string>();
    turnKeys(rows).forEach((turn, index) => map.set(rows[index].key, turn));
    return map;
  }, [rows]);
  const lastTurn = useMemo(() => turnKeys(rows).at(-1) ?? "inicio", [rows]);
  /** La fila bajo la que van «Abrir Anthill» y los workers en marcha. */
  const anchor = useMemo(() => (anthill ? anthillAnchor(shown) : null), [anthill, shown]);
  const users = useMemo(
    () => rows.flatMap((row) => (row.kind === "user" ? [{ key: row.key, text: row.text }] : [])),
    [rows],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);

  // Un turno que se ve terminar apunta cuándo: «Trabajó durante…» lo necesita.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) {
      const last = users.at(-1);
      if (last && !turnEnds.has(last.key)) {
        turnEnds.set(last.key, Date.now());
        setEnded((count) => count + 1);
      }
    }
    wasRunning.current = running;
  }, [running, users]);

  const virtualizer = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 80,
    getItemKey: (index) => shown[index].key,
    overscan: 5,
  });
  const totalSize = virtualizer.getTotalSize();

  // Sigue el final mientras llega texto. Si el usuario sube, deja de seguir.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  });

  /** El turno a la vista: el último cuyo mensaje empieza por encima de un tercio del área. */
  const locate = () => {
    const element = scroller.current;
    if (!element) return;
    const starts = shown.flatMap((row, index) => {
      const measured = virtualizer.measurementsCache[index];
      return row.kind === "user" && measured ? [{ turn: row.key, start: measured.start }] : [];
    });
    setCurrent(currentTurn(starts, element.scrollTop + element.clientHeight / 3));
  };
  // biome-ignore lint: se recalcula cuando cambian las filas.
  useEffect(locate, [shown]);

  const toEnd = () => {
    const element = scroller.current;
    if (!element) return;
    following.current = true;
    setAtEnd(true);
    element.scrollTop = element.scrollHeight;
  };

  const goTo = (turn: string) => {
    const index = shown.findIndex((row) => row.key === turn);
    if (index < 0) return;
    following.current = false;
    setAtEnd(false);
    virtualizer.scrollToIndex(index, { align: "start" });
    setCurrent(turn);
  };

  const toggle = (turn: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(turn)) next.delete(turn);
      else next.add(turn);
      return next;
    });

  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ScrollArea
          viewportRef={scroller}
          data-testid="transcript"
          className="min-h-0 flex-1"
          viewportClassName="transcript-fade"
          onPointerLeave={() => setHovered(null)}
          onScroll={(event) => {
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
            following.current = scrollHeight - scrollTop - clientHeight < 48;
            setAtEnd(following.current);
            locate();
          }}
        >
          <div className="mx-auto max-w-[816px] px-6 pt-6 pb-6">
            {forkOriginInfo && (
              <p data-testid="fork-origin" className="pb-4 text-sm text-muted-foreground">
                Bifurcada de{" "}
                {"missing" in forkOriginInfo ? (
                  <span>una conversación que ya no existe</span>
                ) : (
                  <button
                    type="button"
                    className="cursor-pointer underline hover:text-foreground"
                    onClick={() => onOpenConversation?.(forkOriginInfo.id)}
                  >
                    {forkOriginInfo.title}
                  </button>
                )}
              </p>
            )}
            {thread?.hasMore && (
              <div className="flex justify-center pb-4">
                <Button variant="ghost" data-testid="load-older" onClick={onLoadOlder}>
                  Cargar mensajes anteriores
                </Button>
              </div>
            )}
            <div className="relative w-full" style={{ height: totalSize }}>
              {virtualizer.getVirtualItems().map((item) => {
                const row = shown[item.index];
                const turn = row.kind === "worked" ? row.turn : (turnOf.get(row.key) ?? "inicio");
                // El pie de la última respuesta espera a que termine el turno.
                const end = running && item.index === shown.length - 1 ? undefined : row.end;
                return (
                  <div
                    key={item.key}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    onPointerEnter={() => setHovered(turn)}
                    className={`absolute top-0 left-0 w-full ${row.kind === "user" && item.index > 0 ? "pt-6" : ""} pb-1`}
                    style={{ transform: `translateY(${item.start}px)` }}
                  >
                    {row.kind === "worked" ? (
                      <Worked row={row} onToggle={toggle} />
                    ) : row.kind === "activity" && folded.has(turn) ? (
                      <div className="pl-3">
                        <RowView
                          row={row}
                          running={running && turn === lastTurn}
                          isLastTurn={turn === lastTurn}
                          onAskReview={onAskReview}
                          onFork={onFork}
                        />
                      </div>
                    ) : (
                      <RowView
                        row={row}
                        running={running && turn === lastTurn}
                        isLastTurn={turn === lastTurn}
                        onAskReview={onAskReview}
                        onFork={onFork}
                      />
                    )}
                    {anthill && row.key === anchor && <AnthillFooter anthill={anthill} />}
                    {end && (
                      <TurnFooter
                        id={row.key}
                        end={end}
                        shown={hovered === turn}
                        messageId={row.kind === "worked" ? undefined : row.messageId}
                        canFork={!running || turn !== lastTurn}
                        onFork={onFork}
                      />
                    )}
                    {end && turn === lastTurn && resumen && (
                      <p data-testid="recap" className="pt-1 pr-1 pb-1 text-base text-secondary-foreground">
                        <span className="italic text-muted-foreground">Resumen: </span>
                        {resumen}
                      </p>
                    )}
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
          <IconButton
            data-testid="to-end"
            label="Ir al final"
            onClick={toEnd}
            className="absolute bottom-3 left-1/2 size-8! -translate-x-1/2 border border-card-border bg-card shadow-chip"
          >
            <IconArrowDown />
          </IconButton>
        )}
      </div>
      {users.length > 1 && <TurnNavigator turns={users} current={current} onGo={goTo} />}
    </>
  );
}
