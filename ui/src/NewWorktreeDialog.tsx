// El diálogo «Nuevo worktree» (OC-37): una carpeta aparte del proyecto sobre una rama nueva o existente, con sus
// comandos de preparación. El núcleo lo crea, lo registra bajo su proyecto y abre una conversación en él. La lógica
// (qué rama vale, cuáles están libres, la base elegida) está en worktrees.ts.
import { type JSX, useEffect, useState } from "react";
import { guessTerminalSize } from "./App";
import { send } from "./core";
import type { CommandResult } from "./generated/CommandResult";
import type { RamaGit } from "./generated/RamaGit";
import type { WorktreeGit } from "./generated/WorktreeGit";
import { IconChevronDown } from "./icons";
import type { Project } from "./projects";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";
import { defaultBase, freeBranches, parseSetup, worktreeProblem } from "./worktrees";

type Kind = "nueva" | "existente";

const area =
  "block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 font-mono text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border";

/** Lo que devolvió el núcleo, o el error si ni siquiera respondió. */
async function ask(command: Parameters<typeof send>[0]): Promise<CommandResult> {
  try {
    return await send(command);
  } catch (error) {
    return { type: "error", code: "internal", message: String(error) };
  }
}

export function NewWorktreeDialog({
  project,
  setup,
  onCreated,
  onClose,
}: {
  project: Project;
  /** Los comandos de preparación guardados del proyecto. */
  setup: string[];
  onCreated: (conversation: string) => void;
  onClose: () => void;
}): JSX.Element {
  const espacio = project.espacio.id;
  const [branches, setBranches] = useState<{ ramas: RamaGit[]; worktrees: WorktreeGit[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("nueva");
  const [name, setName] = useState("");
  const [base, setBase] = useState<string | null>(null);
  const [existing, setExisting] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupText, setSetupText] = useState(() => setup.join("\n"));
  const [coreError, setCoreError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let live = true;
    void ask({ type: "list_branches", espacio }).then((result) => {
      if (!live) return;
      if (result.type === "branches") {
        setBranches({ ramas: result.ramas, worktrees: result.worktrees });
        setBase(defaultBase(result.ramas));
        setExisting(freeBranches(result.ramas, result.worktrees)[0]?.nombre ?? "");
      } else {
        setLoadError(result.type === "error" ? result.message : "No se pudieron leer las ramas.");
      }
    });
    return () => {
      live = false;
    };
  }, [espacio]);

  const ramas = branches?.ramas ?? [];
  const worktrees = branches?.worktrees ?? [];
  const free = freeBranches(ramas, worktrees);
  const nueva = kind === "nueva";
  const rama = nueva ? name : existing;
  const problem = branches ? worktreeProblem({ nueva, rama }, ramas, worktrees) : "Leyendo las ramas…";

  const create = async () => {
    if (problem !== null || creating) return;
    setCreating(true);
    setCoreError(null);
    const comandos = parseSetup(setupText);
    if (comandos.join("\n") !== setup.join("\n")) {
      const saved = await ask({ type: "set_worktree_setup", espacio, comandos });
      if (saved.type === "error") {
        setCoreError(saved.message);
        setCreating(false);
        return;
      }
    }
    const result = await ask({
      type: "create_worktree",
      espacio,
      rama,
      nueva,
      base: nueva ? base : null,
      ...guessTerminalSize(),
    });
    if (result.type === "conversation") {
      onCreated(result.info.conversacion.id);
      return;
    }
    setCoreError(result.type === "error" ? result.message : "No se pudo crear el worktree.");
    setCreating(false);
  };

  if (loadError !== null) {
    return (
      <Dialog
        testId="new-worktree-dialog"
        title="Nuevo worktree"
        width={520}
        onClose={onClose}
        footer={
          <Button size="md" variant="secondary" data-testid="worktree-close" onClick={onClose}>
            Cerrar
          </Button>
        }
      >
        <p role="alert" data-testid="worktree-error" className="text-base text-error">
          {loadError}
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog
      testId="new-worktree-dialog"
      title="Nuevo worktree"
      description="Se crea en una carpeta aparte, junto al proyecto, sin los cambios que tengas sin confirmar."
      width={520}
      onClose={onClose}
      footer={
        <>
          <Button size="md" variant="ghost" data-testid="worktree-cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="md"
            variant="primary"
            data-testid="worktree-create"
            disabled={problem !== null || creating}
            onClick={() => void create()}
          >
            Crear
          </Button>
        </>
      }
    >
      {branches === null ? (
        <p data-testid="worktree-loading" className="text-base text-muted-foreground">
          Leyendo las ramas…
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <Segmented<Kind>
            label="Tipo de rama"
            testId="worktree-kind"
            value={kind}
            onChange={(value) => {
              setKind(value);
              setCoreError(null);
            }}
            options={[
              { value: "nueva", label: "Rama nueva" },
              { value: "existente", label: "Rama existente" },
            ]}
          />
          {nueva ? (
            <>
              <Field label="Nombre de la rama" error={name !== "" && problem !== null ? problem : undefined}>
                <TextInput
                  data-testid="worktree-branch"
                  data-autofocus=""
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="tarea/algo"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setCoreError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void create();
                    }
                  }}
                />
              </Field>
              {base !== null && (
                <div className="flex items-center gap-2">
                  <span className="text-base text-foreground">Basada en</span>
                  <Select
                    label="Basada en"
                    testId="worktree-base"
                    value={base}
                    onChange={setBase}
                    options={ramas.map((known) => ({ value: known.nombre, label: known.nombre }))}
                  />
                </div>
              )}
            </>
          ) : free.length === 0 ? (
            <p data-testid="worktree-no-free" className="text-base text-muted-foreground">
              No hay ramas libres: todas están abiertas en alguna carpeta.
            </p>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-base text-foreground">Rama</span>
              <Select
                label="Rama existente"
                testId="worktree-existing"
                value={existing}
                onChange={(value) => {
                  setExisting(value);
                  setCoreError(null);
                }}
                options={free.map((known) => ({ value: known.nombre, label: known.nombre }))}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              data-testid="worktree-setup-toggle"
              aria-expanded={setupOpen}
              aria-controls="worktree-setup-section"
              onClick={() => setSetupOpen((open) => !open)}
              className="flex w-fit items-center gap-1 rounded-lg text-base text-secondary-foreground hover:text-foreground"
            >
              <IconChevronDown className="chevron" style={{ transform: setupOpen ? undefined : "rotate(-90deg)" }} />
              Comandos de preparación
            </button>
            {setupOpen && (
              <div id="worktree-setup-section" className="flex flex-col gap-1.5">
                <textarea
                  data-testid="worktree-setup"
                  aria-label="Comandos de preparación"
                  aria-describedby="worktree-setup-hint"
                  rows={4}
                  spellCheck={false}
                  placeholder="Un comando por línea"
                  value={setupText}
                  onChange={(event) => setSetupText(event.target.value)}
                  className={area}
                />
                <p id="worktree-setup-hint" className="text-sm text-muted-foreground">
                  Se ejecutan en una terminal del worktree nada más crearlo. Por ejemplo, <code>npm ci</code>. Se
                  guardan para este proyecto.
                </p>
              </div>
            )}
          </div>
          {coreError && (
            <p role="alert" data-testid="worktree-error" className="text-sm text-error">
              {coreError}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
