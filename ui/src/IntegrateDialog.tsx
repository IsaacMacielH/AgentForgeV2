// El diálogo «Integrar en el proyecto» (OC-38): los commits que un worktree lleva de ventaja y un botón que los trae
// a la rama del proyecto principal. Si no se puede, dice por qué; si hay conflicto, el núcleo no cambia nada y el
// diálogo lo cuenta. Solo se integran commits: los cambios sin confirmar del worktree se quedan donde están.
import { type JSX, useEffect, useState } from "react";
import { send } from "./core";
import type { CommandResult } from "./generated/CommandResult";
import type { CommitGit } from "./generated/CommitGit";
import type { Project } from "./projects";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ScrollArea } from "./ui/ScrollArea";
import { useToast } from "./ui/Toast";
import { ago, exact } from "./when";
import { integrateSummary } from "./worktrees";

type Status = {
  rama: string | null;
  destino: string | null;
  sucio: boolean;
  commits: CommitGit[];
  impedimento: string | null;
};

/** Lo que devolvió el núcleo, o el error si ni siquiera respondió. */
async function ask(command: Parameters<typeof send>[0]): Promise<CommandResult> {
  try {
    return await send(command);
  } catch (error) {
    return { type: "error", code: "internal", message: String(error) };
  }
}

export function IntegrateDialog({
  worktree,
  onDone,
  onClose,
}: {
  worktree: Project;
  onDone: () => void;
  onClose: () => void;
}): JSX.Element {
  const espacio = worktree.espacio.id;
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void ask({ type: "worktree_status", espacio }).then((result) => {
      if (!live) return;
      if (result.type === "worktree_state") {
        setStatus({
          rama: result.rama,
          destino: result.destino,
          sucio: result.sucio,
          commits: result.commits,
          impedimento: result.impedimento,
        });
      } else {
        setLoadError(result.type === "error" ? result.message : "No se pudo leer el estado del worktree.");
      }
    });
    return () => {
      live = false;
    };
  }, [espacio]);

  const integrate = async () => {
    if (status === null || status.impedimento !== null || running) return;
    setRunning(true);
    setError(null);
    const result = await ask({ type: "integrate_worktree", espacio });
    if (result.type === "done") {
      toast({ tone: "success", title: `Commits integrados en ${status.destino ?? "el proyecto"}` });
      onDone();
      return;
    }
    setError(result.type === "error" ? result.message : "No se pudieron integrar los commits.");
    setRunning(false);
  };

  const now = Date.now();
  const rama = status?.rama ?? worktree.branch ?? worktree.espacio.nombre;
  const destino = status?.destino ?? null;

  return (
    <Dialog
      testId="integrate-dialog"
      title="Integrar en el proyecto"
      width={560}
      onClose={onClose}
      footer={
        loadError !== null ? (
          <Button size="md" variant="secondary" data-testid="integrate-close" onClick={onClose}>
            Cerrar
          </Button>
        ) : (
          <>
            <Button size="md" variant="ghost" data-testid="integrate-cancel" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              size="md"
              variant="primary"
              data-testid="integrate-run"
              disabled={status === null || status.impedimento !== null || running}
              onClick={() => void integrate()}
            >
              {running ? "Integrando…" : integrateSummary(status?.commits.length ?? 0, destino ?? "el proyecto")}
            </Button>
          </>
        )
      }
    >
      {loadError !== null ? (
        <p role="alert" data-testid="integrate-error" className="text-base text-error">
          {loadError}
        </p>
      ) : status === null ? (
        <p data-testid="integrate-loading" className="text-base text-muted-foreground">
          Leyendo el worktree…
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <p data-testid="integrate-route" className="text-base text-foreground">
            De <code>{rama}</code> a <code>{destino ?? "ninguna rama"}</code>
          </p>
          {status.commits.length > 0 && (
            <ScrollArea
              className="min-h-0 rounded-xl border border-card-border"
              viewportClassName="flex flex-col"
              style={{ maxHeight: 256 }}
            >
              <ul aria-label="Commits que se integran" className="flex flex-col">
                {status.commits.map((commit) => (
                  <li
                    key={commit.hash}
                    data-testid="integrate-commit"
                    className="flex items-baseline gap-3 border-b border-card-border px-3 py-2 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 truncate text-base text-foreground" title={commit.asunto}>
                      {commit.asunto}
                    </span>
                    <span className="max-w-40 shrink-0 truncate text-sm text-secondary-foreground">{commit.autor}</span>
                    <span className="shrink-0 text-sm text-muted-foreground" title={exact(commit.fecha_ms)}>
                      {ago(commit.fecha_ms, now)}
                    </span>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}
          {status.sucio && (
            <p data-testid="integrate-dirty" className="text-sm text-secondary-foreground">
              Este worktree tiene cambios sin confirmar: no se integran.
            </p>
          )}
          {status.impedimento !== null && (
            <p data-testid="integrate-impediment" className="text-sm text-warning">
              {status.impedimento}
            </p>
          )}
          {error !== null && (
            <p role="alert" data-testid="integrate-error" className="whitespace-pre-wrap text-sm text-error">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
