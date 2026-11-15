// Panel de Git: cambios preparados y sin preparar, diff del archivo elegido y confirmación.
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffFileView } from "./DiffFileView";
import { send } from "./core";
import { type DiffFile, parseUnifiedDiff } from "./diff";
import type { ArchivoGit } from "./generated/ArchivoGit";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { EstadoGit } from "./generated/EstadoGit";
import type { RamaGit } from "./generated/RamaGit";
import {
  branchLine,
  changeLabel,
  changeLetter,
  commitProblem,
  localBranches,
  newBranchProblem,
  splitChanges,
} from "./git";
import { IconPlus, IconRefresh, IconRemove } from "./icons";
import { isBusy } from "./store";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { ScrollArea } from "./ui/ScrollArea";
import { useToast } from "./ui/Toast";
import { RootSelect, useRoot } from "./ViewerPanels";

function FileRow({
  file,
  isStaged,
  isSelected,
  busy,
  onSelect,
  onAction,
}: {
  file: ArchivoGit;
  isStaged: boolean;
  isSelected: boolean;
  busy: boolean;
  onSelect: () => void;
  onAction: () => void;
}) {
  const cambio = isStaged ? file.preparado : file.sin_preparar;
  if (!cambio) return null;

  const letter = changeLetter(cambio);
  const label = changeLabel(cambio);

  const lastSlash = file.ruta.lastIndexOf("/");
  const dir = lastSlash >= 0 ? file.ruta.slice(0, lastSlash + 1) : "";
  const name = lastSlash >= 0 ? file.ruta.slice(lastSlash + 1) : file.ruta;

  return (
    <div
      data-testid="git-file"
      data-staged={isStaged ? "true" : undefined}
      onClick={onSelect}
      className={`group flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-secondary/60 ${
        isSelected ? "bg-secondary" : ""
      }`}
    >
      <span
        title={label}
        className="w-4 shrink-0 font-mono text-xs font-semibold text-muted-foreground select-none"
      >
        {letter}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-xs">
        {dir && <span className="text-muted-foreground">{dir}</span>}
        <span className="text-foreground">{name}</span>
      </span>
      {file.conflicto && (
        <span className="shrink-0 text-xs font-medium text-warning">conflicto</span>
      )}
      {isStaged ? (
        <IconButton
          label="Quitar de lo preparado"
          data-testid="git-unstage"
          size={24}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onAction();
          }}
        >
          <IconRemove />
        </IconButton>
      ) : (
        <IconButton
          label="Preparar"
          data-testid="git-stage"
          size={24}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onAction();
          }}
        >
          <IconPlus />
        </IconButton>
      )}
    </div>
  );
}

export function GitPanel({ conversation }: { conversation: ConversationInfo }): JSX.Element {
  const toast = useToast();
  const [chosen, choose] = useRoot(conversation);
  const [estado, setEstado] = useState<EstadoGit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ ruta: string; preparado: boolean } | null>(null);
  const [diffFile, setDiffFile] = useState<DiffFile | null>(null);
  const [message, setMessage] = useState("");
  const [ramas, setRamas] = useState<RamaGit[]>([]);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const branchButtonRef = useRef<HTMLButtonElement>(null);

  const id = conversation.conversacion.id;
  const roots = conversation.conversacion.raices;
  const busy = isBusy(conversation.turn);
  const prevBusy = useRef(busy);

  const load = useCallback(async () => {
    if (!chosen) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "status" },
    });
    if (result.type === "git_result" && result.resultado.tipo === "status") {
      setEstado(result.resultado.estado);
      setError(null);
    } else if (result.type === "error") {
      setEstado(null);
      setError(result.message);
    }
  }, [id, chosen]);

  // Al montarse y al cambiar de carpeta
  useEffect(() => {
    void load();
  }, [load]);

  // Cada vez que el turno de la conversación deja de estar en curso
  useEffect(() => {
    if (prevBusy.current && !busy) {
      void load();
    }
    prevBusy.current = busy;
  }, [busy, load]);

  const selectFile = async (ruta: string, preparado: boolean) => {
    if (selected?.ruta === ruta && selected?.preparado === preparado) {
      setSelected(null);
      setDiffFile(null);
      return;
    }
    setSelected({ ruta, preparado });
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "file_diff", ruta, preparado },
    });
    if (result.type === "git_result" && result.resultado.tipo === "file_diff") {
      const files = parseUnifiedDiff(result.resultado.texto);
      setDiffFile(files[0] ?? null);
      setError(null);
    } else if (result.type === "error") {
      setDiffFile(null);
      setError(result.message);
    }
  };

  const stageFile = async (ruta: string) => {
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "stage", rutas: [ruta] },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      if (selected?.ruta === ruta && !selected.preparado) {
        setSelected(null);
        setDiffFile(null);
      }
      await load();
    }
  };

  const unstageFile = async (ruta: string) => {
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "unstage", rutas: [ruta] },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      if (selected?.ruta === ruta && selected.preparado) {
        setSelected(null);
        setDiffFile(null);
      }
      await load();
    }
  };

  const stageAll = async () => {
    if (!estado) return;
    const { unstaged } = splitChanges(estado);
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "stage", rutas: unstaged.map((f) => f.ruta) },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      setSelected(null);
      setDiffFile(null);
      await load();
    }
  };

  const unstageAll = async () => {
    if (!estado) return;
    const { staged } = splitChanges(estado);
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "unstage", rutas: staged.map((f) => f.ruta) },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      setSelected(null);
      setDiffFile(null);
      await load();
    }
  };

  const doCommit = async () => {
    if (!estado) return;
    const problem = commitProblem(estado, message, busy);
    if (problem !== null) return;

    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "commit", mensaje: message },
    });
    if (result.type === "git_result" && result.resultado.tipo === "committed") {
      const hash = result.resultado.hash;
      setMessage("");
      setSelected(null);
      setDiffFile(null);
      setError(null);
      toast({ title: `Commit ${hash.slice(0, 7)}` });
      await load();
    } else if (result.type === "error") {
      setError(result.message);
    }
  };

  const refreshAfterChange = useCallback(async () => {
    await load();
  }, [load]);

  const openBranchMenu = async () => {
    if (!chosen) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "branches" },
    });
    if (result.type === "git_result" && result.resultado.tipo === "branches") {
      setRamas(result.resultado.ramas);
      setBranchMenuOpen(true);
      setError(null);
    } else if (result.type === "error") {
      setError(result.message);
    }
  };

  const doSwitch = async (branchName: string) => {
    if (!chosen) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "switch", rama: branchName },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      setSelected(null);
      setDiffFile(null);
      await refreshAfterChange();
    }
  };

  const newProblem = newBranchProblem(newBranchName, ramas);

  const doCreateBranch = async () => {
    if (!chosen || newProblem !== null || busy) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "create_branch", nombre: newBranchName },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      setNewBranchOpen(false);
      setNewBranchName("");
      setSelected(null);
      setDiffFile(null);
      await refreshAfterChange();
    }
  };

  const branchesList = localBranches(ramas);
  const branchMenuItems: MenuItem[] = [
    ...branchesList.map((rama) => ({
      kind: "radio" as const,
      label: rama.nombre,
      testId: `git-branch-${rama.nombre}`,
      checked: rama.actual,
      disabled: busy || rama.actual,
      onSelect: () => void doSwitch(rama.nombre),
    })),
    { kind: "separator" as const },
    {
      kind: "action" as const,
      label: "Nueva rama…",
      testId: "git-menu-new-branch",
      disabled: busy,
      onAction: () => {
        setNewBranchName("");
        setNewBranchOpen(true);
      },
    },
    {
      kind: "action" as const,
      label: "Stashes…",
      testId: "git-menu-stashes",
      onAction: () => {},
    },
  ];

  const { staged, unstaged } = useMemo(
    () => (estado ? splitChanges(estado) : { staged: [], unstaged: [] }),
    [estado],
  );

  const problem = estado ? commitProblem(estado, message, busy) : "Cargando…";
  const noChanges = estado ? estado.archivos.length === 0 : false;

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background"
      data-testid="git-panel"
      data-root={chosen}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        {roots.length > 1 && (
          <RootSelect conversation={conversation} root={chosen} onChange={choose} />
        )}
        {estado && (
          <button
            type="button"
            ref={branchButtonRef}
            data-testid="git-branch"
            onClick={() => {
              if (branchMenuOpen) {
                setBranchMenuOpen(false);
              } else {
                void openBranchMenu();
              }
            }}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-sm text-muted-foreground hover:bg-secondary/60 hover:text-foreground cursor-pointer outline-none"
          >
            <span>{branchLine(estado)}</span>
          </button>
        )}
        <IconButton
          label="Actualizar"
          data-testid="git-refresh"
          className="ml-auto"
          onClick={() => void load()}
        >
          <IconRefresh />
        </IconButton>
      </header>

      {!estado ? (
        <div className="flex-1 p-3">
          {error && (
            <div role="alert" data-testid="git-error" className="text-sm text-muted-foreground">
              {error}
            </div>
          )}
        </div>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              data-testid="git-error"
              className="border-b border-error/20 bg-error/10 px-3 py-2 text-sm text-error"
            >
              {error}
            </div>
          )}

          <ScrollArea className="min-h-0 flex-1" viewportClassName="p-3 space-y-4">
            {busy && (
              <div className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
                Un agente está trabajando: los cambios se pueden mirar, no tocar.
              </div>
            )}

            {noChanges ? (
              <p className="text-sm text-muted-foreground">No hay cambios.</p>
            ) : (
              <>
                {/* Grupo Preparado */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <span>Preparado</span>
                      <span className="tabular-nums font-mono">({staged.length})</span>
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="git-unstage-all"
                      disabled={staged.length === 0 || busy}
                      onClick={() => void unstageAll()}
                    >
                      Quitar todo
                    </Button>
                  </div>
                  <div className="space-y-0.5">
                    {staged.map((file) => (
                      <FileRow
                        key={`staged-${file.ruta}`}
                        file={file}
                        isStaged={true}
                        isSelected={selected?.ruta === file.ruta && selected?.preparado === true}
                        busy={busy}
                        onSelect={() => void selectFile(file.ruta, true)}
                        onAction={() => void unstageFile(file.ruta)}
                      />
                    ))}
                  </div>
                </div>

                {/* Grupo Sin preparar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <span>Sin preparar</span>
                      <span className="tabular-nums font-mono">({unstaged.length})</span>
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="git-stage-all"
                      disabled={unstaged.length === 0 || busy}
                      onClick={() => void stageAll()}
                    >
                      Preparar todo
                    </Button>
                  </div>
                  <div className="space-y-0.5">
                    {unstaged.map((file) => (
                      <FileRow
                        key={`unstaged-${file.ruta}`}
                        file={file}
                        isStaged={false}
                        isSelected={selected?.ruta === file.ruta && selected?.preparado === false}
                        busy={busy}
                        onSelect={() => void selectFile(file.ruta, false)}
                        onAction={() => void stageFile(file.ruta)}
                      />
                    ))}
                  </div>
                </div>

                {/* Diff del archivo seleccionado */}
                {diffFile && (
                  <div className="mt-4 pt-2 border-t border-border">
                    <DiffFileView
                      file={diffFile}
                      commentable={false}
                      conversation={id}
                    />
                  </div>
                )}
              </>
            )}
          </ScrollArea>

          {/* Caja de commit al pie y fija */}
          <div className="shrink-0 border-t border-border bg-card p-3">
            <div className="flex items-start gap-2">
              <textarea
                rows={3}
                aria-label="Mensaje del commit"
                data-testid="git-message"
                placeholder="Mensaje del commit"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    if (!problem) void doCommit();
                  }
                }}
                className="block flex-1 resize-none rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-sm text-foreground placeholder:text-placeholder hover:border-glass-border focus:outline-none focus:border-primary"
              />
              <Button
                variant="primary"
                data-testid="git-commit"
                disabled={problem !== null}
                title={problem ?? undefined}
                onClick={() => void doCommit()}
              >
                Confirmar
              </Button>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Los hooks del repositorio no se ejecutan al confirmar desde aquí.
            </p>
          </div>
        </>
      )}

      {branchMenuOpen && (
        <Menu
          label="Ramas"
          anchorRef={branchButtonRef}
          items={branchMenuItems}
          onClose={() => setBranchMenuOpen(false)}
        />
      )}

      {newBranchOpen && (
        <Dialog
          title="Nueva rama"
          testId="git-new-branch-dialog"
          onClose={() => setNewBranchOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setNewBranchOpen(false)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                data-testid="git-create-branch"
                disabled={newProblem !== null || busy}
                onClick={() => void doCreateBranch()}
              >
                Crear
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Se crea desde donde estás y cambias a ella.
            </p>
            <Field
              label="Nombre de la rama"
              error={newBranchName !== "" && newProblem !== null ? newProblem : undefined}
            >
              <TextInput
                data-testid="git-new-branch"
                data-autofocus=""
                autoComplete="off"
                spellCheck={false}
                placeholder="tarea/algo"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void doCreateBranch();
                  }
                }}
              />
            </Field>
          </div>
        </Dialog>
      )}
    </div>
  );
}
