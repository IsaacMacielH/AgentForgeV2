import { type JSX, useState } from "react";
import { send } from "./core";
import type { ProgramadaId } from "./generated/ProgramadaId";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { TareaProgramada } from "./generated/TareaProgramada";
import { IconArrowBack, IconEdit, IconTrash } from "./icons";
import type { Project } from "./projects";
import { describeSchedule } from "./schedule";
import { ScheduledTaskDialog } from "./ScheduledTaskDialog";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { IconButton } from "./ui/IconButton";
import { ScrollArea } from "./ui/ScrollArea";
import { Switch } from "./ui/Switch";
import { useToast } from "./ui/Toast";
import { ago, exact } from "./when";

export function ScheduledTasks(props: {
  tareas: TareaProgramada[];
  projects: Project[];
  providers: ProviderInfo[];
  onOpenConversation: (id: string) => void;
  onBack: () => void;
}): JSX.Element {
  const { tareas, projects, providers, onOpenConversation, onBack } = props;
  const toast = useToast();
  const [editorTask, setEditorTask] = useState<TareaProgramada | null | "new">(null);
  const [confirmDelete, setConfirmDelete] = useState<TareaProgramada | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  const toggleActive = async (tarea: TareaProgramada, activa: boolean) => {
    await send({
      type: "save_scheduled_task",
      tarea: { ...tarea, activa },
    });
  };

  const runNow = async (tarea: TareaProgramada) => {
    setRunningId(tarea.id);
    const result = await send({
      type: "run_scheduled_task",
      id: tarea.id,
    });
    setRunningId(null);
    if (result.type === "conversation") {
      const convId = result.info.conversacion.id;
      toast({
        title: "Tarea lanzada",
        action: {
          label: "Abrir",
          onAction: () => onOpenConversation(convId),
        },
      });
    } else if (result.type === "error") {
      toast({
        title: "No se pudo ejecutar la tarea",
        description: result.message,
        tone: "error",
      });
    }
  };

  const deleteSchedule = async (id: ProgramadaId) => {
    await send({
      type: "remove_scheduled_task",
      id,
    });
    setConfirmDelete(null);
  };

  const projectMap = new Map(projects.map((p) => [p.espacio.id, p]));
  const projectsWithTasks = projects
    .map((p) => ({
      project: p,
      tasks: tareas.filter((t) => t.espacio === p.espacio.id),
    }))
    .filter((entry) => entry.tasks.length > 0);

  const orphanTasks = tareas.filter((t) => !projectMap.has(t.espacio));

  const renderTaskRow = (tarea: TareaProgramada) => (
    <div
      key={tarea.id}
      data-testid="scheduled-task"
      className="flex items-center justify-between gap-4 rounded-xl border border-card-border bg-card p-4"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="pt-0.5">
          <Switch
            checked={tarea.activa}
            onChange={(activa) => void toggleActive(tarea, activa)}
            label="Activa"
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-medium text-foreground">
              {tarea.nombre}
            </h3>
            <span className="text-sm text-muted-foreground">·</span>
            <span className="text-sm text-muted-foreground">
              {describeSchedule(tarea.horario)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
            <span>
              {tarea.activa && tarea.proxima_ms !== null
                ? `Próxima: ${exact(tarea.proxima_ms)}`
                : "Apagada"}
            </span>
            {tarea.ultima && (
              <>
                <span>·</span>
                <span>Última: {ago(tarea.ultima.cuando_ms, Date.now())}</span>
                {tarea.ultima.conversacion && (
                  <button
                    type="button"
                    data-testid="scheduled-open"
                    onClick={() => onOpenConversation(tarea.ultima!.conversacion!)}
                    className="cursor-default text-primary hover:underline"
                  >
                    Abrir conversación
                  </button>
                )}
                {tarea.ultima.error && (
                  <span className="text-warning">{tarea.ultima.error}</span>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          variant="ghost"
          data-testid="scheduled-run"
          disabled={runningId === tarea.id}
          onClick={() => void runNow(tarea)}
        >
          Ejecutar ahora
        </Button>
        <IconButton
          label="Editar"
          data-testid="scheduled-edit"
          onClick={() => setEditorTask(tarea)}
        >
          <IconEdit />
        </IconButton>
        <IconButton
          label="Borrar"
          data-testid="scheduled-remove"
          onClick={() => setConfirmDelete(tarea)}
        >
          <IconTrash />
        </IconButton>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-6 py-4">
        <div className="flex items-center gap-3">
          <Button
            size="md"
            variant="ghost"
            onClick={onBack}
            icon={<IconArrowBack />}
          >
            Volver
          </Button>
          <h1 className="axes-ui text-xl font-semibold tracking-[-0.24px] text-foreground">
            Tareas programadas
          </h1>
        </div>
        <Button
          size="md"
          variant="primary"
          data-testid="scheduled-new"
          disabled={projects.length === 0}
          onClick={() => setEditorTask("new")}
        >
          Nueva tarea
        </Button>
      </header>
      <div className="shrink-0 border-b border-border bg-sidebar px-6 py-2 text-sm text-muted-foreground">
        Se ejecutan solas mientras AgentForge siga abierto o en segundo plano. Lo que
        tocaba con AgentForge cerrado no se recupera.
      </div>

      <ScrollArea className="flex-1" viewportClassName="p-6">
        {tareas.length === 0 ? (
          <p
            data-testid="scheduled-empty"
            className="py-12 text-center text-sm text-muted-foreground"
          >
            Todavía no hay ninguna. Una tarea programada envía un encargo a una
            hora, en una conversación nueva.
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            {projectsWithTasks.map(({ project, tasks }) => (
              <section key={project.espacio.id} className="flex flex-col gap-2">
                <h2 className="axes-ui text-sm font-medium tracking-[-0.18px] text-muted-foreground">
                  {project.espacio.nombre}
                </h2>
                <div className="flex flex-col gap-2">{tasks.map(renderTaskRow)}</div>
              </section>
            ))}
            {orphanTasks.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="axes-ui text-sm font-medium tracking-[-0.18px] text-muted-foreground">
                  Otros proyectos
                </h2>
                <div className="flex flex-col gap-2">{orphanTasks.map(renderTaskRow)}</div>
              </section>
            )}
          </div>
        )}
      </ScrollArea>

      {editorTask !== null && (
        <ScheduledTaskDialog
          initialTask={editorTask === "new" ? null : editorTask}
          projects={projects}
          providers={providers}
          onClose={() => setEditorTask(null)}
        />
      )}

      {confirmDelete && (
        <Dialog
          testId="scheduled-delete-dialog"
          title={`¿Borrar la tarea programada ${confirmDelete.nombre}?`}
          description="Se eliminará la programación. Las conversaciones que ya se hayan ejecutado no se borrarán."
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <Button size="md" variant="ghost" onClick={() => setConfirmDelete(null)}>
                Cancelar
              </Button>
              <Button
                size="md"
                variant="destructive"
                data-testid="scheduled-confirm-delete"
                onClick={() => void deleteSchedule(confirmDelete.id)}
              >
                Borrar
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
