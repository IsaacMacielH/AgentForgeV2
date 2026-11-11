import { useCallback, useEffect, useState } from "react";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { DirEntry } from "./generated/DirEntry";

const small = "text-sm text-secondary-foreground underline hover:text-foreground";

function RootSelect({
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
      <span className="truncate font-mono text-sm text-secondary-foreground" title={roots[0]?.ruta}>
        {roots[0]?.ruta}
      </span>
    );
  }
  return (
    <>
      <label className="sr-only" htmlFor="viewer-root">
        Carpeta
      </label>
      <select
        id="viewer-root"
        value={root}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 truncate rounded-lg bg-transparent px-1 py-0.5 font-mono text-sm text-secondary-foreground hover:bg-secondary"
      >
        {roots.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.ruta}
          </option>
        ))}
      </select>
    </>
  );
}

function useRoot(conversation: ConversationInfo): [string, (root: string) => void] {
  const roots = conversation.conversacion.raices;
  const [chosen, setChosen] = useState<string | null>(null);
  const root = roots.some((candidate) => candidate.id === chosen) ? (chosen as string) : roots[0].id;
  return [root, setChosen];
}

function lineClass(line: string): string {
  if (line.startsWith("+") && !line.startsWith("+++")) return "text-success";
  if (line.startsWith("-") && !line.startsWith("---")) return "text-error";
  if (line.startsWith("@@")) return "text-warning";
  if (line.startsWith("diff ")) return "font-medium text-foreground";
  return "text-secondary-foreground";
}

/** El parche de lo último que cambió. Se vuelve a pedir al terminar cada turno. */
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
      <header className="flex items-center gap-3 border-b border-border px-3 py-1.5">
        <RootSelect conversation={conversation} root={chosen} onChange={choose} />
        <span className="shrink-0 text-sm text-muted-foreground" data-testid="diff-origin">
          {origin}
        </span>
        <button type="button" className={`${small} ml-auto shrink-0`} onClick={() => void load()}>
          Actualizar
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {problem && <p className="text-base text-secondary-foreground">{problem}</p>}
        {!problem && !text && <p className="text-base text-muted-foreground">Nada que mostrar.</p>}
        <pre className="font-mono text-sm leading-[1.5]" data-testid="diff-text">
          {text.split("\n").map((line, index) => (
            // biome-ignore lint: las líneas de un parche no cambian de sitio.
            <div key={index} className={lineClass(line)}>
              {line || " "}
            </div>
          ))}
        </pre>
        {cut && <p className="mt-2 text-sm text-muted-foreground">Recortado: pesa más de 1 MB.</p>}
      </div>
    </div>
  );
}

function join(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/** Abrir el panel de archivos ya en este archivo (lo pide el buscador). */
export type FileRequest = { conversation: string; root: string; path: string };

/** Las carpetas y archivos de una raíz, de solo lectura. */
export function FilesPanel({
  conversation,
  request,
  onHandled,
}: {
  conversation: ConversationInfo;
  request?: FileRequest | null;
  onHandled?: () => void;
}) {
  const [root, choose] = useRoot(conversation);
  const [folder, setFolder] = useState("");
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [cut, setCut] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const id = conversation.conversacion.id;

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
      <header className="flex items-center gap-3 border-b border-border px-3 py-1.5">
        <RootSelect
          conversation={conversation}
          root={root}
          onChange={(next) => {
            choose(next);
            setFolder("");
            setFile(null);
          }}
        />
        {file && (
          <button
            type="button"
            className={`${small} ml-auto shrink-0`}
            data-testid="files-back"
            onClick={() => {
              setFile(null);
              setProblem(null);
            }}
          >
            Volver a la lista
          </button>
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
            <pre className="px-1 font-mono text-sm leading-[1.5]" data-testid="file-text">
              {text}
            </pre>
          </>
        ) : (
          <ul>
            {folder && (
              <li>
                <button
                  type="button"
                  className="w-full rounded-lg px-2 py-1 text-left text-secondary-foreground hover:bg-secondary"
                  data-testid="files-up"
                  onClick={() => setFolder(parent)}
                >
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
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-secondary"
                  onClick={() => {
                    const path = join(folder, entry.nombre);
                    if (entry.carpeta) setFolder(path);
                    else void open(path);
                  }}
                >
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
