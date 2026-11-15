import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatComment, formatQuote, type LineRange, pickLine } from "./comments";
import { insertIntoComposer } from "./composerBus";
import { type Editor, listEditors, send } from "./core";
import { DiffFileView } from "./DiffFileView";
import { parseUnifiedDiff } from "./diff";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { DirEntry } from "./generated/DirEntry";
import { IconArrowBack, IconFile, IconFolder, IconOpenInNew, IconRefresh } from "./icons";
import { LineComment } from "./LineComment";
import { joinRoot, openInMenuItems } from "./openIn";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { Menu } from "./ui/Menu";
import { ScrollArea } from "./ui/ScrollArea";
import { Select } from "./ui/Select";
import { useToast } from "./ui/Toast";

/** La cabecera de un panel: 40 px, como la franja de pestañas. */
const header = "flex h-10 shrink-0 items-center gap-2 border-b border-border px-1.5";

/** La carpeta que se mira; con varias, un desplegable. */
export function RootSelect({
  conversation,
  root,
  onChange,
}: {
  conversation: ConversationInfo;
  root: string;
  onChange: (root: string) => void;
}) {
  const roots = conversation.conversacion.raices;
  if (roots.length < 2) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 px-1.5 text-sm text-secondary-foreground">
        <IconFolder className="shrink-0" />
        <span className="truncate font-mono">{roots[0]?.ruta}</span>
      </span>
    );
  }
  return (
    <Select
      label="Carpeta"
      testId="viewer-root"
      icon={<IconFolder />}
      value={root}
      onChange={onChange}
      options={roots.map((candidate) => ({ value: candidate.id, label: candidate.ruta }))}
    />
  );
}

export function useRoot(conversation: ConversationInfo): [string, (root: string) => void] {
  const roots = conversation.conversacion.raices;
  const [chosen, setChosen] = useState<string | null>(null);
  const root = roots.some((candidate) => candidate.id === chosen) ? (chosen as string) : roots[0].id;
  return [root, setChosen];
}

/** El parche de lo último que cambió, archivo por archivo. Se vuelve a pedir al terminar cada turno. */
export function DiffPanel({ conversation }: { conversation: ConversationInfo }) {
  const [root, setRoot] = useState<string | null>(null);
  const [chosen, choose] = useRoot(conversation);
  const [text, setText] = useState("");
  const [origin, setOrigin] = useState("");
  const [cut, setCut] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = conversation.conversacion.id;
  const turn = conversation.turn.state;
  const updated = conversation.updated_at_ms;
  const files = useMemo(() => parseUnifiedDiff(text), [text]);

  const load = useCallback(async () => {
    setRoot(chosen);
    const result = await send({ type: "get_diff", conversation: id, root: chosen });
    if (result.type === "diff") {
      setText(result.texto);
      setOrigin(result.origen);
      setCut(result.recortado);
      setProblem(null);
    } else if (result.type === "error") {
      setProblem(result.message);
    }
  }, [id, chosen]);

  // biome-ignore lint: \`updated\` y \`turn\` son justo lo que debe volver a pedirlo.
  useEffect(() => {
    if (turn !== "running") void load();
  }, [load, turn, updated]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="diff-panel" data-root={root ?? ""}>
      <header className={header}>
        <RootSelect conversation={conversation} root={chosen} onChange={choose} />
        <span className="shrink-0 text-sm text-muted-foreground" data-testid="diff-origin">
          {origin}
        </span>
        <IconButton label="Actualizar" className="ml-auto" onClick={() => void load()}>
          <IconRefresh />
        </IconButton>
      </header>
      <ScrollArea className="min-h-0 flex-1" viewportClassName="p-3">
        {problem && <p className="text-base text-secondary-foreground">{problem}</p>}
        {!problem && files.length === 0 && <p className="text-base text-muted-foreground">Nada que mostrar.</p>}
        <div className="flex flex-col gap-3" data-testid="diff-text">
          {files.map((file) => (
            <DiffFileView key={`${file.oldPath ?? ""}:${file.path}`} file={file} commentable conversation={id} />
          ))}
        </div>
        {cut && <p className="mt-2 text-sm text-muted-foreground">Recortado: pesa más de 1 MB.</p>}
      </ScrollArea>
    </div>
  );
}

function join(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/** Un archivo con más líneas que estas se pinta entero, sin números que se pulsen. */
const MAX_COMMENTABLE_LINES = 5000;

/** Las líneas de un texto; el salto final no abre otra línea. */
function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Abrir el panel de archivos ya en este archivo (lo pide el buscador). */
export type FileRequest = { conversation: string; root: string; path: string };

/** Las carpetas y archivos de una raíz, de solo lectura. Los números de línea del archivo abierto eligen un
 * rango (con Mayús lo extienden) que se comenta o se cita hacia el compositor (fase OC-19). */
export function FilesPanel({
  conversation,
  request,
  onHandled,
  editors: propEditors,
}: {
  conversation: ConversationInfo;
  request?: FileRequest | null;
  onHandled?: () => void;
  editors?: Editor[];
}) {
  const [loadedEditors, setLoadedEditors] = useState<Editor[]>(propEditors ?? []);
  useEffect(() => {
    if (propEditors) {
      setLoadedEditors(propEditors);
      return;
    }
    void listEditors().then(setLoadedEditors, () => setLoadedEditors([]));
  }, [propEditors]);
  const editors = propEditors ?? loadedEditors;

  const [root, choose] = useRoot(conversation);
  const [folder, setFolder] = useState("");
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [cut, setCut] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [range, setRange] = useState<LineRange | null>(null);
  const openInTrigger = useRef<HTMLButtonElement>(null);
  const [openInOpen, setOpenInOpen] = useState(false);
  const toast = useToast();
  const id = conversation.conversacion.id;
  const lines = useMemo(() => splitLines(text), [text]);
  const commentable = lines.length <= MAX_COMMENTABLE_LINES;

  const rootPath = conversation.conversacion.raices.find((candidate) => candidate.id === root)?.ruta ?? "";
  const targetPath = file ? joinRoot(rootPath, file) : "";

  /** Lleva el rango al compositor (con nota o sin ella) y lo quita. */
  const deliver = (note: string | null) => {
    if (!range) return;
    const quoted = lines.slice(range.from - 1, range.to);
    const message = note === null ? formatQuote(range, quoted) : formatComment(range, quoted, note);
    insertIntoComposer({ conversation: id, text: message });
    setRange(null);
    toast({ title: "Añadido al mensaje" });
  };

  useEffect(() => {
    void send({ type: "list_dir", conversation: id, root, path: folder }).then((result) => {
      if (result.type === "entries") {
        setEntries(result.entries);
        setCut(result.recortado);
        setProblem(null);
      } else if (result.type === "error") {
        setProblem(result.message);
      }
    });
  }, [id, root, folder]);

  const open = async (path: string, inRoot = root) => {
    setFile(path);
    setText("");
    setRange(null);
    const result = await send({ type: "read_file", conversation: id, root: inRoot, path });
    if (result.type === "file_text") {
      setText(result.texto);
      setProblem(null);
    } else if (result.type === "error") {
      setProblem(result.message);
    }
  };

  // El buscador pide un archivo concreto: se muestra su carpeta y su texto.
  useEffect(() => {
    if (!request || request.conversation !== id) return;
    choose(request.root);
    setFolder(request.path.includes("/") ? request.path.slice(0, request.path.lastIndexOf("/")) : "");
    void open(request.path, request.root);
    onHandled?.();
    // biome-ignore lint: solo debe reaccionar a una petición nueva.
  }, [request]);

  const parent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="files-panel">
      <header className={header}>
        <RootSelect
          conversation={conversation}
          root={root}
          onChange={(next) => {
            choose(next);
            setFolder("");
            setFile(null);
            setRange(null);
          }}
        />
        {file && (
          <div className="ml-auto flex items-center gap-1">
            <IconButton
              ref={openInTrigger}
              data-testid="open-file-in"
              label="Abrir en…"
              aria-haspopup="menu"
              aria-expanded={openInOpen}
              onClick={() => setOpenInOpen((open) => !open)}
            >
              <IconOpenInNew />
            </IconButton>
            {openInOpen && (
              <Menu
                label="Abrir en…"
                anchorRef={openInTrigger}
                align="end"
                onClose={() => setOpenInOpen(false)}
                items={openInMenuItems(targetPath, editors, toast, range ? range.from : undefined)}
              />
            )}
            <Button
              variant="ghost"
              data-testid="files-back"
              icon={<IconArrowBack />}
              onClick={() => {
                setFile(null);
                setProblem(null);
                setRange(null);
              }}
            >
              Volver a la lista
            </Button>
          </div>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-2 text-base">
        {problem && (
          <p className="p-1 text-secondary-foreground" data-testid="files-problem">
            {problem}
          </p>
        )}
        {file ? (
          <>
            <p className="px-1 pb-2 font-mono text-sm text-muted-foreground">{file}</p>
            {commentable ? (
              // Las líneas largas se desplazan en horizontal aquí dentro; el campo de comentario se queda a la
              // vista con el ancho de esta zona (`100cqw`).
              <div className="@container overflow-x-auto">
                <div
                  className="grid w-max min-w-full grid-cols-[auto_1fr] font-mono text-sm leading-[1.5]"
                  data-testid="file-text"
                >
                  {lines.map((line, index) => {
                    const number = index + 1;
                    const picked = range !== null && number >= range.from && number <= range.to;
                    return (
                      // biome-ignore lint: las líneas de un archivo abierto no cambian de sitio.
                      <Fragment key={index}>
                        <div
                          data-testid="file-line"
                          data-picked={picked || undefined}
                          className={`col-span-full grid grid-cols-subgrid ${picked ? "bg-secondary" : ""}`}
                        >
                          {/* El número se pinta con `::before`: así no entra en el texto del archivo ni al copiarlo. */}
                          <button
                            type="button"
                            data-testid="file-line-number"
                            data-line={number}
                            aria-label={`Comentar la línea ${number}`}
                            // Con Mayús, el clic no debe extender también la selección de texto.
                            onMouseDown={(event) => {
                              if (event.shiftKey) event.preventDefault();
                            }}
                            onClick={(event) => setRange(pickLine(range, file, "new", number, event.shiftKey))}
                            className="cursor-default px-2 text-right text-muted-foreground tabular-nums select-none before:content-[attr(data-line)] hover:text-foreground"
                          />
                          <span className="pr-3 whitespace-pre">{line || " "}</span>
                        </div>
                        {range && number === range.to && (
                          <div className="col-span-full">
                            <div className="sticky left-0 w-[100cqw]">
                              <LineComment
                                range={range}
                                onSubmit={(note) => deliver(note)}
                                onCancel={() => setRange(null)}
                                onQuote={() => deliver(null)}
                              />
                            </div>
                          </div>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                <p className="px-1 pb-2 text-sm text-muted-foreground" data-testid="file-too-long">
                  Archivo muy largo: sin comentarios por línea
                </p>
                <pre className="px-1 font-mono text-sm leading-[1.5]" data-testid="file-text">
                  {text}
                </pre>
              </>
            )}
          </>
        ) : (
          <ul className="flex flex-col gap-px">
            {folder && (
              <li>
                <button
                  type="button"
                  className="flex h-8 w-full cursor-default items-center gap-2 rounded-lg px-2 text-left text-secondary-foreground hover:bg-secondary hover:text-foreground"
                  data-testid="files-up"
                  onClick={() => setFolder(parent)}
                >
                  <IconFolder className="shrink-0 text-muted-foreground" />
                  ..
                </button>
              </li>
            )}
            {entries.map((entry) => (
              <li key={entry.nombre}>
                <button
                  type="button"
                  data-testid="file-entry"
                  data-name={entry.nombre}
                  className="flex h-8 w-full cursor-default items-center gap-2 rounded-lg px-2 text-left text-secondary-foreground hover:bg-secondary hover:text-foreground"
                  onClick={() => {
                    const path = join(folder, entry.nombre);
                    if (entry.carpeta) setFolder(path);
                    else void open(path);
                  }}
                >
                  {entry.carpeta ? (
                    <IconFolder className="shrink-0 text-muted-foreground" />
                  ) : (
                    <IconFile className="shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 truncate">
                    {entry.nombre}
                    {entry.carpeta && "/"}
                  </span>
                </button>
              </li>
            ))}
            {entries.length === 0 && !problem && (
              <li className="px-2 py-1 text-muted-foreground">Carpeta vacía.</li>
            )}
            {cut && <li className="px-2 py-1 text-sm text-muted-foreground">Hay más: se muestran 2000.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
