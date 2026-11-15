// Panel de Git: cambios preparados y sin preparar, diff del archivo elegido y confirmación.
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffFileView } from "./DiffFileView";
import { send } from "./core";
import { type DiffFile, parseUnifiedDiff } from "./diff";
import type { ArchivoGit } from "./generated/ArchivoGit";
import type { CommitGit } from "./generated/CommitGit";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { EstadoGit } from "./generated/EstadoGit";
import type { RamaGit } from "./generated/RamaGit";
import type { StashGit } from "./generated/StashGit";
import {
  branchLine,
  changeLabel,
  changeLetter,
  commitProblem,
  localBranches,
  newBranchProblem,
  shortHash,
  splitChanges,
} from "./git";
import { IconArrowDown, IconArrowUp, IconPlus, IconRefresh, IconRemove } from "./icons";
import { isBusy } from "./store";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { ScrollArea } from "./ui/ScrollArea";
import { Tabs } from "./ui/Tabs";
import { useToast } from "./ui/Toast";
import { RootSelect, useRoot } from "./ViewerPanels";
import { ago, exact } from "./when";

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

export function GitPanel({
  conversation,
  canGenerate = false,
}: {
  conversation: ConversationInfo;
  canGenerate?: boolean;
}): JSX.Element {
  const toast = useToast();
  const [chosen, choose] = useRoot(conversation);
  const [estado, setEstado] = useState<EstadoGit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ ruta: string; preparado: boolean } | null>(null);
  const [diffFile, setDiffFile] = useState<DiffFile | null>(null);
  const [message, setMessage] = useState("");
  const [generating, setGenerating] = useState(false);
  const [replacePrompt, setReplacePrompt] = useState<string | null>(null);
  const [tab, setTab] = useState<"changes" | "history">("changes");
  const [commits, setCommits] = useState<CommitGit[] | null>(null);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [hasMoreCommits, setHasMoreCommits] = useState(false);
  const commitsRef = useRef<CommitGit[] | null>(null);
  commitsRef.current = commits;

  const [stashesOpen, setStashesOpen] = useState(false);
  const [stashes, setStashes] = useState<StashGit[]>([]);
  const [stashMessage, setStashMessage] = useState("");

  const [ramas, setRamas] = useState<RamaGit[]>([]);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const branchButtonRef = useRef<HTMLButtonElement>(null);

  const [pullDialogOpen, setPullDialogOpen] = useState(false);
  const [pushDialogOpen, setPushDialogOpen] = useState(false);
  const [prDialogOpen, setPrDialogOpen] = useState(false);
  const [runningAction, setRunningAction] = useState<"pull" | "push" | "pr" | null>(null);
  const [pullError, setPullError] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const [prError, setPrError] = useState<string | null>(null);
  const [prTitle, setPrTitle] = useState("");
  const [prBase, setPrBase] = useState("main");
  const [prBody, setPrBody] = useState("");
  const [prDraft, setPrDraft] = useState(false);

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

  const loadHistory = useCallback(
    async (reset = false) => {
      if (!chosen) return;
      setLoadingCommits(true);
      const skip = reset ? 0 : (commitsRef.current?.length ?? 0);
      const result = await send({
        type: "git",
        conversation: id,
        root: chosen,
        op: { op: "log", limite: 50, saltar: skip },
      });
      setLoadingCommits(false);
      if (result.type === "git_result" && result.resultado.tipo === "log") {
        const fetched = result.resultado.commits;
        setCommits((prev) => (reset || prev === null ? fetched : [...prev, ...fetched]));
        setHasMoreCommits(fetched.length === 50);
        setError(null);
      } else if (result.type === "error") {
        setError(result.message);
      }
    },
    [id, chosen],
  );

  // Al montarse y al cambiar de carpeta
  useEffect(() => {
    void load();
    setCommits(null);
  }, [load]);

  // Cada vez que el turno de la conversación deja de estar en curso
  useEffect(() => {
    if (prevBusy.current && !busy) {
      void load();
      if (tab === "history") {
        void loadHistory(true);
      }
    }
    prevBusy.current = busy;
  }, [busy, load, tab, loadHistory]);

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

  const doGenerate = async () => {
    if (!chosen || generating || staged.length === 0 || busy) return;
    setGenerating(true);
    const result = await send({
      type: "suggest_commit_message",
      conversation: id,
      root: chosen,
    });
    setGenerating(false);
    if (result.type === "auxiliary_reply") {
      setError(null);
      if (message.trim() === "") {
        setMessage(result.texto);
      } else {
        setReplacePrompt(result.texto);
      }
    } else if (result.type === "error") {
      setError(result.message);
    }
  };

  const loadStashes = useCallback(async () => {
    if (!chosen) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "stashes" },
    });
    if (result.type === "git_result" && result.resultado.tipo === "stashes") {
      setStashes(result.resultado.stashes);
    } else if (result.type === "error") {
      setError(result.message);
    }
  }, [id, chosen]);

  const refreshAfterChange = useCallback(async () => {
    await load();
    if (tab === "history") {
      await loadHistory(true);
    }
  }, [load, tab, loadHistory]);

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

  const doStashPush = async () => {
    if (!chosen || noChanges || busy) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "stash_push", mensaje: stashMessage.trim() },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      setStashMessage("");
      setSelected(null);
      setDiffFile(null);
      await loadStashes();
      await refreshAfterChange();
    }
  };

  const doStashPop = async (indice: number) => {
    if (!chosen || busy) return;
    const result = await send({
      type: "git",
      conversation: id,
      root: chosen,
      op: { op: "stash_pop", indice },
    });
    if (result.type === "error") {
      setError(result.message);
    } else {
      setError(null);
      await loadStashes();
      await refreshAfterChange();
    }
  };

  const doPull = async () => {
    if (!chosen || runningAction !== null) return;
    setRunningAction("pull");
    setPullError(null);
    const result = await send({
      type: "pull_git",
      conversation: id,
      root: chosen,
    });
    setRunningAction(null);
    if (result.type === "done") {
      setPullDialogOpen(false);
      toast({ title: "Cambios traídos de origin." });
      await refreshAfterChange();
    } else if (result.type === "error") {
      setPullError(result.message);
    }
  };

  const doPush = async () => {
    if (!chosen || runningAction !== null) return;
    setRunningAction("push");
    setPushError(null);
    const result = await send({
      type: "push_git",
      conversation: id,
      root: chosen,
    });
    setRunningAction(null);
    if (result.type === "done") {
      setPushDialogOpen(false);
      toast({ title: "Rama publicada en origin." });
      await refreshAfterChange();
    } else if (result.type === "error") {
      setPushError(result.message);
    }
  };

  const doPr = async () => {
    if (!chosen || runningAction !== null || !prTitle.trim() || !prBase.trim()) return;
    setRunningAction("pr");
    setPrError(null);
    const result = await send({
      type: "create_pull_request",
      conversation: id,
      root: chosen,
      titulo: prTitle.trim(),
      cuerpo: prBody,
      base: prBase.trim(),
      borrador: prDraft,
    });
    setRunningAction(null);
    if (result.type === "pull_request") {
      setPrDialogOpen(false);
      try {
        await navigator.clipboard.writeText(result.url);
      } catch {
        // En navegadores donde clipboard requiera permisos especiales
      }
      toast({ title: `Pull request: ${result.url}` });
    } else if (result.type === "error") {
      setPrError(result.message);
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
      onAction: () => {
        setStashMessage("");
        setStashesOpen(true);
        void loadStashes();
      },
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
        {estado && (
          <div className="ml-auto flex items-center gap-1">
            <IconButton
              label={runningAction === "pull" ? "Trayendo…" : "Traer"}
              data-testid="git-pull"
              disabled={!estado.rama || !noChanges || busy || runningAction !== null}
              onClick={() => {
                setPullError(null);
                setPullDialogOpen(true);
              }}
            >
              <IconArrowDown />
            </IconButton>
            <IconButton
              label={runningAction === "push" ? "Publicando…" : "Publicar"}
              data-testid="git-push"
              disabled={!estado.rama || !noChanges || busy || runningAction !== null}
              onClick={() => {
                setPushError(null);
                setPushDialogOpen(true);
              }}
            >
              <IconArrowUp />
            </IconButton>
            <Button
              variant="secondary"
              size="sm"
              data-testid="git-pr"
              disabled={!estado.rama || !noChanges || busy || runningAction !== null}
              onClick={() => {
                setPrError(null);
                setPrTitle(commits && commits.length > 0 ? commits[0].asunto : (estado.rama ?? ""));
                setPrBase(estado.rama === "main" ? "master" : "main");
                setPrBody("");
                setPrDraft(false);
                setPrDialogOpen(true);
              }}
            >
              {runningAction === "pr" ? "Abriendo…" : "Pull request"}
            </Button>
            <IconButton
              label="Actualizar"
              data-testid="git-refresh"
              onClick={() => {
                void load();
                if (tab === "history") {
                  void loadHistory(true);
                }
              }}
            >
              <IconRefresh />
            </IconButton>
          </div>
        )}
        {!estado && (
          <IconButton
            label="Actualizar"
            data-testid="git-refresh"
            className="ml-auto"
            onClick={() => {
              void load();
              if (tab === "history") {
                void loadHistory(true);
              }
            }}
          >
            <IconRefresh />
          </IconButton>
        )}
      </header>

      {estado && (
        <div className="shrink-0 border-b border-border px-3 py-1">
          <Tabs
            label="Vistas de Git"
            testId="git-tab"
            value={tab}
            onChange={(newTab) => {
              const next = newTab as "changes" | "history";
              setTab(next);
              if (next === "history" && commits === null) {
                void loadHistory(true);
              }
            }}
            tabs={[
              { id: "changes", label: "Cambios", data: { "data-testid": "git-tab-changes" } },
              { id: "history", label: "Historial", data: { "data-testid": "git-tab-history" } },
            ]}
          />
        </div>
      )}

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

          {tab === "changes" ? (
            <>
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
                  <div className="flex flex-col items-stretch gap-2 shrink-0">
                    {canGenerate && (
                      <Button
                        variant="ghost"
                        data-testid="git-generate"
                        disabled={generating || staged.length === 0 || busy}
                        title="Generar el mensaje: envía el diff de lo preparado a tu modelo auxiliar"
                        aria-label="Generar el mensaje: envía el diff de lo preparado a tu modelo auxiliar"
                        onClick={() => void doGenerate()}
                      >
                        {generating ? "Generando…" : "Generar"}
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      data-testid="git-commit"
                      disabled={problem !== null || generating}
                      title={problem ?? undefined}
                      onClick={() => void doCommit()}
                    >
                      Confirmar
                    </Button>
                  </div>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Los hooks del repositorio no se ejecutan al confirmar desde aquí.
                </p>
              </div>
            </>
          ) : (
            <ScrollArea className="min-h-0 flex-1" viewportClassName="p-3 space-y-2">
              {commits === null && loadingCommits ? (
                <p className="text-sm text-muted-foreground">Cargando commits…</p>
              ) : commits && commits.length > 0 ? (
                <>
                  <div className="space-y-1">
                    {commits.map((c) => (
                      <div
                        key={c.hash}
                        data-testid="git-commit-row"
                        className="flex items-start justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-secondary/40 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">{c.asunto}</div>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="font-mono">{shortHash(c.hash)}</span>
                            <span>·</span>
                            <span className="truncate">{c.autor}</span>
                          </div>
                        </div>
                        <span
                          className="shrink-0 text-xs text-muted-foreground whitespace-nowrap"
                          title={exact(c.fecha_ms)}
                        >
                          {ago(c.fecha_ms, Date.now())}
                        </span>
                      </div>
                    ))}
                  </div>
                  {hasMoreCommits && (
                    <div className="pt-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="git-load-more"
                        disabled={loadingCommits}
                        onClick={() => void loadHistory(false)}
                      >
                        {loadingCommits ? "Cargando…" : "Cargar más"}
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Todavía no hay commits.</p>
              )}
            </ScrollArea>
          )}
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

      {stashesOpen && (
        <Dialog
          title="Stashes"
          testId="git-stashes"
          onClose={() => setStashesOpen(false)}
          footer={
            <Button variant="ghost" onClick={() => setStashesOpen(false)}>
              Cerrar
            </Button>
          }
        >
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              Guardar deja la carpeta limpia y aparta también los archivos nuevos. Recuperar los devuelve y quita el stash de la lista.
            </p>

            <div className="flex flex-col gap-2 rounded-xl border border-border bg-card/50 p-3">
              <Field label="Mensaje">
                <TextInput
                  data-testid="git-stash-message"
                  placeholder="Mensaje opcional"
                  value={stashMessage}
                  disabled={busy}
                  onChange={(e) => setStashMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !noChanges && !busy) {
                      e.preventDefault();
                      void doStashPush();
                    }
                  }}
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  data-testid="git-stash-push"
                  disabled={noChanges || busy}
                  onClick={() => void doStashPush()}
                >
                  Guardar los cambios actuales
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Stashes guardados ({stashes.length})
              </span>
              {stashes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No hay stashes guardados.</p>
              ) : (
                <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
                  {stashes.map((s) => (
                    <div
                      key={s.indice}
                      data-testid="git-stash-row"
                      className="flex items-center justify-between gap-3 rounded-lg border border-border p-2.5 text-sm"
                    >
                      <div className="min-w-0 flex-1 truncate">
                        <span className="font-mono text-xs text-muted-foreground mr-2">
                          stash@{`{${s.indice}}`}
                        </span>
                        <span className="text-foreground">{s.mensaje || "(sin mensaje)"}</span>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="git-stash-pop"
                        disabled={busy}
                        onClick={() => void doStashPop(s.indice)}
                      >
                        Recuperar
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Dialog>
      )}

      {replacePrompt !== null && (
        <Dialog
          title="¿Sustituir el mensaje que has escrito?"
          testId="git-replace-message-dialog"
          onClose={() => setReplacePrompt(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setReplacePrompt(null)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                data-testid="git-replace-confirm"
                onClick={() => {
                  setMessage(replacePrompt);
                  setReplacePrompt(null);
                }}
              >
                Sustituir
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Ya has escrito un mensaje. Si aceptas, se sustituirá por el sugerido por el modelo auxiliar.
            </p>
            <div className="rounded-xl border border-border bg-card/50 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
              {replacePrompt}
            </div>
          </div>
        </Dialog>
      )}

      {pullDialogOpen && estado && (
        <Dialog
          title="Traer cambios"
          testId="git-pull-dialog"
          onClose={() => {
            if (runningAction === null) setPullDialogOpen(false);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={runningAction !== null}
                onClick={() => setPullDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                variant="primary"
                data-testid="git-pull-confirm"
                disabled={runningAction !== null}
                onClick={() => void doPull()}
              >
                {runningAction === "pull" ? "Trayendo…" : "Traer"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-foreground">
              Traerá los cambios de <span className="font-semibold">origin</span> sin fusionar.
            </p>
            <div className="rounded-lg border border-border bg-card/50 p-2.5 text-xs text-muted-foreground space-y-1">
              <div>
                <span className="font-medium text-foreground">Remoto:</span> origin
              </div>
              <div>
                <span className="font-medium text-foreground">Rama:</span> {estado.rama}
              </div>
            </div>
            {pullError && (
              <div
                role="alert"
                data-testid="git-pull-error"
                className="rounded-md border border-error/20 bg-error/10 px-3 py-2 text-sm text-error whitespace-pre-wrap"
              >
                {pullError}
              </div>
            )}
          </div>
        </Dialog>
      )}

      {pushDialogOpen && estado && (
        <Dialog
          title="Publicar rama"
          testId="git-push-dialog"
          onClose={() => {
            if (runningAction === null) setPushDialogOpen(false);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={runningAction !== null}
                onClick={() => setPushDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                variant="primary"
                data-testid="git-push-confirm"
                disabled={runningAction !== null}
                onClick={() => void doPush()}
              >
                {runningAction === "push" ? "Publicando…" : "Publicar"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-foreground">
              Se enviará la rama <span className="font-semibold">{estado.rama}</span> a{" "}
              <span className="font-semibold">origin</span>. No se puede deshacer desde aquí.
            </p>
            <div className="rounded-lg border border-border bg-card/50 p-2.5 text-xs text-muted-foreground space-y-1">
              <div>
                <span className="font-medium text-foreground">Remoto:</span> origin
              </div>
              <div>
                <span className="font-medium text-foreground">Rama:</span> {estado.rama}
              </div>
            </div>
            {pushError && (
              <div
                role="alert"
                data-testid="git-push-error"
                className="rounded-md border border-error/20 bg-error/10 px-3 py-2 text-sm text-error whitespace-pre-wrap"
              >
                {pushError}
              </div>
            )}
          </div>
        </Dialog>
      )}

      {prDialogOpen && estado && (
        <Dialog
          title="Abrir pull request"
          testId="git-pr-dialog"
          onClose={() => {
            if (runningAction === null) setPrDialogOpen(false);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={runningAction !== null}
                onClick={() => setPrDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                variant="primary"
                data-testid="git-pr-confirm"
                disabled={runningAction !== null || !prTitle.trim() || !prBase.trim()}
                onClick={() => void doPr()}
              >
                {runningAction === "pr" ? "Abriendo…" : "Abrir pull request"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-foreground">
              Abrirá una pull request en <span className="font-semibold">origin</span> para fusionar{" "}
              <span className="font-semibold">{estado.rama}</span>.
            </p>
            <div className="rounded-lg border border-border bg-card/50 p-2.5 text-xs text-muted-foreground space-y-1">
              <div>
                <span className="font-medium text-foreground">Remoto:</span> origin
              </div>
              <div>
                <span className="font-medium text-foreground">Rama origen:</span> {estado.rama}
              </div>
            </div>
            <Field label="Título">
              <TextInput
                data-testid="git-pr-title"
                data-autofocus=""
                placeholder="Título de la pull request"
                value={prTitle}
                disabled={runningAction !== null}
                onChange={(e) => setPrTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && prTitle.trim() && prBase.trim() && runningAction === null) {
                    e.preventDefault();
                    void doPr();
                  }
                }}
              />
            </Field>
            <Field label="Rama base">
              <TextInput
                data-testid="git-pr-base"
                placeholder="main"
                value={prBase}
                disabled={runningAction !== null}
                onChange={(e) => setPrBase(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && prTitle.trim() && prBase.trim() && runningAction === null) {
                    e.preventDefault();
                    void doPr();
                  }
                }}
              />
            </Field>
            <Field label="Descripción">
              <textarea
                data-testid="git-pr-body"
                rows={3}
                placeholder="Descripción opcional"
                value={prBody}
                disabled={runningAction !== null}
                onChange={(e) => setPrBody(e.target.value)}
                className="block w-full resize-none rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-sm text-foreground placeholder:text-placeholder hover:border-glass-border focus:outline-none focus:border-primary disabled:opacity-50"
              />
            </Field>
            <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="git-pr-draft"
                checked={prDraft}
                disabled={runningAction !== null}
                onChange={(e) => setPrDraft(e.target.checked)}
                className="rounded border-border text-primary focus:ring-primary"
              />
              <span>Crear como borrador (draft)</span>
            </label>
            {prError && (
              <div
                role="alert"
                data-testid="git-pr-error"
                className="rounded-md border border-error/20 bg-error/10 px-3 py-2 text-sm text-error whitespace-pre-wrap"
              >
                {prError}
              </div>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
