// El chat de una conversación: transcripción, avisos, permisos y el cuadro de escribir.
// Es lo mismo con una conversación sola que con la ventana dividida: cada panel lleva el suyo.
import { useCallback, useEffect, useMemo, useState } from "react";
import { runningLine } from "./anthill";
import { ApprovalCard } from "./ApprovalCard";
import { Composer } from "./Composer";
import { insertIntoComposer } from "./composerBus";
import { send } from "./core";
import { Home } from "./Home";
import { ACTION_LABEL, type ErrorAction, lastUserText, turnProblem } from "./errors";
import { ForkDialog } from "./ForkDialog";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { OrigenComando } from "./generated/OrigenComando";
import type { UsoTurno } from "./generated/UsoTurno";
import { GoalDialog } from "./GoalDialog";
import { GoalStrip } from "./GoalStrip";
import { providerNotice } from "./picker";
import { currentPlan } from "./plan";
import { PlanStrip } from "./PlanStrip";
import type { Project } from "./projects";
import { queueHeld } from "./queue";
import { QueuedStrip } from "./QueuedStrip";
import { ReviewDialog } from "./ReviewDialog";
import { ReviewStrip } from "./ReviewStrip";
import { forkOrigin } from "./rows";
import { espacioName } from "./sidebarView";
import { approvalsOf, isBusy, providerOf, type State, tuiOf } from "./store";
import { SuggestionChip } from "./SuggestionChip";
import { isFinished, taskOfConversation } from "./tasks";
import { ChatActionsContext, RootsContext, TasksContext, Transcript } from "./Transcript";
import { Button } from "./ui/Button";
import { useToast } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";

export function ConversationPane({
  state,
  conversation: current,
  connected,
  run,
  select,
  loadThread,
  loadOlder,
  onSettings,
  onEditRoles,
  onOpenTerminal,
  onOpenTui,
  onCloseTerminal,
  onMode,
  onAddRoot,
  onOpenFile,
  onReview,
  onOpenAnthill,
  projects,
  onNewIn,
  onOpenFolder,
  onMultiRun,
  onShell,
  onEditConversationTitle,
}: {
  state: State;
  conversation: ConversationInfo;
  connected: boolean;
  run: (command: Command) => Promise<CommandResult>;
  select: (conversation: string) => void;
  /** Trae su hilo. */
  loadThread: (conversation: string) => Promise<void>;
  /** Trae los mensajes anteriores. */
  loadOlder: (conversation: string) => Promise<void>;
  onSettings: () => void;
  /** Abre Ajustes en sus roles. */
  onEditRoles: () => void;
  /** Abre una terminal en la carpeta de esta conversación. */
  onOpenTerminal: () => void;
  /** Abre la terminal interactiva de la conversación, con la orden ya escrita si se pasa una. Sin él (la ventana pequeña), no hay botón de terminal. */
  onOpenTui?: (initialCommand?: string) => void;
  /** Cierra la terminal donde sigue su CLI. */
  onCloseTerminal: (terminal: string) => void;
  onMode: (mode: ModoPermisos, preset: string | null, agent: string | null) => void;
  onAddRoot: () => void;
  /** Abre un archivo de una carpeta suya en el panel de archivos. */
  onOpenFile: (root: string, path: string) => void;
  /** Abre el diff de sus carpetas. */
  onReview: () => void;
  /** Abre el panel de Anthill, o lo enfoca si ya está abierto. Sin él (la ventana pequeña no tiene paneles), no hay botón. */
  onOpenAnthill?: () => void;
  /** Los proyectos conocidos, para el selector de proyecto del compositor. */
  projects: Project[];
  /** Una conversación nueva en esa carpeta. */
  onNewIn: (folder: string) => void;
  /** Una conversación nueva en una carpeta que se elige. */
  onOpenFolder: () => void;
  /** Abre el lanzador de multi-runs con lo escrito. Resuelve `true` si se lanzó. */
  onMultiRun: (text: string) => Promise<boolean>;
  /** Ejecuta un comando en la terminal del proyecto. Resuelve `false` si falló. */
  onShell: (command: string) => Promise<boolean>;
  /** Enfoca la edición del título de esa conversación en la barra lateral (`/rename` sin título). */
  onEditConversationTitle?: (conversation: string) => void;
}) {
  const id = current.conversacion.id;
  const running = current.turn.state === "running";
  const thread = state.threads[id];
  const threadLoaded = thread !== undefined;
  const isChat = state.espacios.some((espacio) => espacio.id === current.conversacion.espacio && espacio.chats);
  // El diálogo del objetivo, abierto desde el compositor o desde su franja.
  const [goalOpen, setGoalOpen] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [forkMessage, setForkMessage] = useState<string | null>(null);
  const toast = useToast();
  const [dismissedSuggestion, setDismissedSuggestion] = useState<string | null>(null);
  const objetivo = current.conversacion.objetivo;

  // Al abrirla, y al terminar su turno: lo guardado es la versión definitiva.
  useEffect(() => {
    if (!running) void loadThread(id);
  }, [id, running, loadThread]);

  // Con un turno en curso, al abrirla también hay que traer lo que ya llegó.
  useEffect(() => {
    if (running && !threadLoaded) void loadThread(id);
  }, [id, running, threadLoaded, loadThread]);

  const pendingApprovals = approvalsOf(state, id);
  const provider = providerOf(state, current);
  const agentName = provider?.nombre ?? "La CLI";
  const problem = turnProblem(current.turn, agentName);
  const retryText = lastUserText(thread?.messages);
  // El consumo del último turno que lo informó: el primer `uso` desde el final.
  const lastUsage = useMemo(() => {
    const messages = thread?.messages ?? [];
    for (let index = messages.length - 1; index >= 0; index--) {
      const uso: UsoTurno | null = messages[index].uso;
      if (uso !== null) return uso;
    }
    return null;
  }, [thread?.messages]);
  // El plan del último turno del agente, si lo trae: se pinta sobre el compositor.
  const plan = useMemo(() => currentPlan(thread?.messages ?? []), [thread?.messages]);
  const onAction = (action: ErrorAction) => {
    if (action === "settings") onSettings();
    else if (action === "terminal") onOpenTerminal();
    else if (retryText) {
      void run({ type: "send_message", conversation: id, text: retryText, attachments: [], command_source: null });
    }
  };
  // Si el turno ya falló por la sesión, su recuadro lo dice con su botón: el aviso del proveedor sobra.
  const notice = problem?.action === "terminal" ? null : providerNotice(provider);
  const tui = tuiOf(state, id);
  const firstRoot = current.conversacion.raices[0];
  const removeRoot = useCallback(
    (root: string) => {
      void run({ type: "remove_root", conversation: id, root });
    },
    [run, id],
  );
  const rootIds = current.conversacion.raices.map((root) => root.id).join("|");
  const locked = !connected || isBusy(current.turn);
  const roots = useMemo(
    () => ({ roots: rootIds.split("|"), locked, onRemove: removeRoot }),
    [rootIds, locked, removeRoot],
  );
  const conversations = state.conversations;
  const providers = state.providers;
  const tasks = useMemo(
    () => ({
      tasks: state.tareas,
      titleOf: (other: string) =>
        conversations.find((info) => info.conversacion.id === other)?.conversacion.titulo ?? "Worker",
      agentName: (agent: string) => providers.find((candidate) => candidate.id === agent)?.nombre ?? agent,
      disabled: !connected,
      onOpen: select,
      onCancel: (task: string) => void run({ type: "cancel_task", task }),
    }),
    [state.tareas, conversations, providers, connected, select, run],
  );
  const actions = useMemo(() => ({ openFile: onOpenFile, review: onReview }), [onOpenFile, onReview]);
  // El hilo de un worker lo escribe su orquestador: aquí solo se mira.
  const workerTask = taskOfConversation(state.tareas, id);
  const orchestrator = workerTask
    ? state.conversations.find((info) => info.conversacion.id === workerTask.orquestador)
    : undefined;

  // El hilo de un worker de un hormiguero también lo lleva su coordinador: aquí solo se mira.
  const hormiga = current.conversacion.hormiga;
  const coordinator = hormiga
    ? state.conversations.find((info) => info.conversacion.id === hormiga.hormiguero)
    : undefined;
  const swarm = hormiga ? state.hormigueros.find((known) => known.id === hormiga.hormiguero) : undefined;
  // El hormiguero de este coordinador: sus workers en marcha van bajo su último mensaje con una llamada.
  const ownSwarm = state.hormigueros.find((known) => known.id === id);
  const anthill = useMemo(
    () =>
      current.conversacion.forma_trabajo === "anthill"
        ? { running: ownSwarm ? runningLine(ownSwarm) : null, onOpen: onOpenAnthill }
        : undefined,
    [current.conversacion.forma_trabajo, ownSwarm, onOpenAnthill],
  );
  const readOnly = workerTask !== undefined || hormiga !== null;

  const canAskReview =
    !readOnly &&
    !current.conversacion.revisa_a &&
    current.conversacion.revision?.estado !== "en_curso";
  const canFork = !readOnly && !current.conversacion.tarea;
  const forkOriginInfo = useMemo(() => forkOrigin(current, state.conversations), [current, state.conversations]);

  // `/clear` y `/new`: conversación nueva en su mismo espacio, con su proveedor y modelo.
  const newSameConversation = async () => {
    const folder = current.conversacion.raices[0]?.ruta;
    const result = isChat
      ? await run({ type: "create_chat" })
      : folder
        ? await run({ type: "create_conversation", folder })
        : null;
    if (!result || result.type !== "conversation") return;
    const created = result.info.conversacion;
    select(created.id);
    if (
      created.agente !== current.conversacion.agente ||
      created.modelo !== current.conversacion.modelo ||
      created.esfuerzo !== current.conversacion.esfuerzo
    ) {
      void run({
        type: "set_agent",
        conversation: created.id,
        agent: current.conversacion.agente,
        model: current.conversacion.modelo,
        effort: current.conversacion.esfuerzo,
      });
    }
  };

  // `/fork`: bifurca desde el último mensaje cargado; sin ninguno, avisa y no llama al núcleo.
  const forkFromLastMessage = () => {
    const last = thread?.messages.at(-1);
    if (!last) {
      toast({ title: "Aún no hay mensajes que bifurcar.", tone: "warning" });
      return;
    }
    setForkMessage(last.id);
  };

  // Sin mensajes todavía, es el inicio: la marca y el saludo sobre el compositor.
  const home = threadLoaded && thread.messages.length === 0 && !thread.hasMore && !isBusy(current.turn) && !readOnly;

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col ${home ? "home-glow" : ""}`}>
      {hormiga && (
        <div className="mx-auto w-full max-w-[816px] px-6 pt-3">
          <div
            role="status"
            data-testid="anthill-worker-thread"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-card-border bg-card px-4 py-3 text-base text-secondary-foreground"
          >
            <span className="min-w-0">
              Worker @{hormiga.nombre} del enjambre{swarm && swarm.titulo.trim() !== "" ? ` «${swarm.titulo.trim()}»` : ""}.
              Lo lleva su coordinador.
            </span>
            {coordinator && (
              <button
                type="button"
                data-testid="anthill-worker-coordinator"
                onClick={() => select(coordinator.conversacion.id)}
                className="shrink-0 text-foreground underline"
              >
                Ir al coordinador
              </button>
            )}
          </div>
        </div>
      )}
      {home ? (
        <Home />
      ) : (
        <RootsContext.Provider value={roots}>
          <TasksContext.Provider value={tasks}>
            <ChatActionsContext.Provider value={actions}>
              <Transcript
                thread={thread}
                running={running}
                resumen={current.conversacion.resumen}
                onLoadOlder={() => void loadOlder(id)}
                onAskReview={canAskReview ? () => setReviewDialogOpen(true) : undefined}
                onFork={canFork ? (msgId) => setForkMessage(msgId) : undefined}
                forkOriginInfo={forkOriginInfo}
                onOpenConversation={select}
                anthill={anthill}
              />
            </ChatActionsContext.Provider>
          </TasksContext.Provider>
        </RootsContext.Provider>
      )}
      {current.turn.state === "queued" && (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
          <div
            role="status"
            data-testid="turn-queued"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-card-border bg-card px-3 py-2 text-base text-secondary-foreground"
          >
            <span className="min-w-0 break-words">{current.turn.reason}</span>
            {current.turn.can_use_worktree && (
              <Tooltip content="Empieza desde el último commit: no incluye los cambios sin confirmar.">
                <Button
                  data-testid="use-worktree"
                  disabled={!connected}
                  onClick={() => void run({ type: "use_worktree", conversation: id })}
                >
                  Usar un worktree
                </Button>
              </Tooltip>
            )}
          </div>
        </div>
      )}
      {firstRoot?.estado_config === "sin_cargar" && (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
          <div
            role="status"
            data-testid="repo-config-notice"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-base text-secondary-foreground"
          >
            <span className="min-w-0">
              Este repositorio tiene {firstRoot.elementos_config.join(", ")}: ¿cargarlos? Hasta entonces no se
              ejecuta nada de eso, y sus instrucciones llegan igualmente.
            </span>
            <span className="flex shrink-0 gap-2">
              <Button
                data-testid="repo-config-skip"
                disabled={!connected}
                onClick={() => void run({ type: "set_repo_config", conversation: id, load: false })}
              >
                No cargar
              </Button>
              <Button
                data-testid="repo-config-load"
                disabled={!connected}
                onClick={() => void run({ type: "set_repo_config", conversation: id, load: true })}
              >
                Cargar
              </Button>
            </span>
          </div>
        </div>
      )}
      {provider?.aviso && (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
          <p
            role="status"
            data-testid="agent-warning"
            className="flex gap-2 rounded-lg border border-warning-border bg-card px-3 py-2 text-base text-secondary-foreground"
          >
            <span aria-hidden className="text-warning">
              ⚠
            </span>
            {provider.aviso}
          </p>
        </div>
      )}
      {notice && (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
          <p
            role="status"
            data-testid="provider-notice"
            className="rounded-lg border border-card-border bg-card px-3 py-2 text-base text-secondary-foreground"
          >
            {notice}
          </p>
        </div>
      )}
      {problem && (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
          <div
            role="alert"
            className="flex items-center gap-3 rounded-lg border border-card-border bg-card px-3 py-2 text-base text-secondary-foreground"
          >
            <p data-testid="turn-problem" className="min-w-0 flex-1">
              {problem.text}
            </p>
            {problem.action && (problem.action !== "retry" || retryText) && (
              <Button
                data-testid="turn-problem-action"
                disabled={!connected}
                onClick={() => problem.action && onAction(problem.action)}
              >
                {ACTION_LABEL[problem.action]}
              </Button>
            )}
          </div>
        </div>
      )}
      <ApprovalCard
        key={pendingApprovals[0]?.id}
        approvals={pendingApprovals}
        agentName={agentName}
        disabled={!connected}
        onResolve={(approvals, decision) => void run({ type: "resolve_approval", approvals, decision })}
      />
      {tui && (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-2">
          <div
            role="status"
            data-testid="tui-open"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-card-border bg-card px-3 py-2 text-base text-secondary-foreground"
          >
            <span className="min-w-0">
              Esta conversación sigue en su terminal. Ciérrala para volver a escribir aquí.
            </span>
            <Button data-testid="tui-close" onClick={() => onCloseTerminal(tui.id)}>
              Cerrar la terminal
            </Button>
          </div>
        </div>
      )}
      {hormiga ? null : workerTask ? (
        <div className="mx-auto w-full max-w-[816px] px-6 pb-5">
          <div
            role="status"
            data-testid="worker-thread"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-card-border bg-card px-4 py-3 text-base text-secondary-foreground"
          >
            <span className="min-w-0">
              Hilo de un worker: lo lleva{" "}
              {orchestrator ? (
                <button
                  type="button"
                  data-testid="worker-orchestrator"
                  onClick={() => select(orchestrator.conversacion.id)}
                  className="text-foreground underline"
                >
                  {orchestrator.conversacion.titulo}
                </button>
              ) : (
                "su orquestador"
              )}
              , y aquí solo se mira.
            </span>
            {!isFinished(workerTask.estado) && (
              <Button
                data-testid="worker-stop"
                disabled={!connected}
                onClick={() => void run({ type: "cancel_task", task: workerTask.id })}
              >
                Detener
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          {objetivo && (
            <GoalStrip
              objetivo={objetivo}
              disabled={!connected}
              onPause={() => void run({ type: "pause_goal", conversation: id })}
              onResume={() => void run({ type: "resume_goal", conversation: id })}
              onEdit={() => setGoalOpen(true)}
            />
          )}
          {goalOpen && objetivo && (
            <GoalDialog
              objetivo={objetivo}
              onSave={async (texto, presupuesto) => {
                // Con `send` y no `run`: el error se dice en el diálogo, no también en la ventana.
                const result = await send({ type: "set_goal", conversation: id, texto, presupuesto_tokens: presupuesto });
                return result.type === "error" ? result.message : null;
              }}
              onRemove={() => {
                setGoalOpen(false);
                void run({ type: "clear_goal", conversation: id });
              }}
              onClose={() => setGoalOpen(false)}
            />
          )}
          {current.conversacion.revision && (
            <ReviewStrip
              revision={current.conversacion.revision}
              disabled={!connected}
              onOpen={() => select(current.conversacion.revision!.conversacion)}
              onSendBack={() => void run({ type: "send_review_back", conversation: id })}
              onDismiss={() => void run({ type: "dismiss_review", conversation: id })}
            />
          )}
          {reviewDialogOpen && (
            <ReviewDialog
              conversation={current}
              providers={state.providers}
              onStarted={(_reviewer) => setReviewDialogOpen(false)}
              onClose={() => setReviewDialogOpen(false)}
            />
          )}
          {forkMessage && (
            <ForkDialog
              conversation={current}
              message={forkMessage}
              providers={state.providers}
              onForked={(newId) => {
                setForkMessage(null);
                select(newId);
              }}
              onClose={() => setForkMessage(null)}
            />
          )}
          <QueuedStrip
            items={current.en_cola}
            held={queueHeld(current.turn, current.en_cola.length)}
            disabled={!connected}
            onEdit={(item) => {
              // Primero se quita: si se pusiera antes en el campo, el evento volvería a pintar la fila.
              void run({ type: "remove_queued", conversation: id, id: item.id }).then((result) => {
                if (result.type !== "error") {
                  insertIntoComposer({ conversation: id, text: item.texto, attachments: item.adjuntos });
                }
              });
            }}
            onRemove={(item) => void run({ type: "remove_queued", conversation: id, id: item.id })}
            onDeliver={() => void run({ type: "deliver_queued", conversation: id })}
          />
          {plan && <PlanStrip pasos={plan} running={isBusy(current.turn)} />}
          {current.conversacion.sugerencia &&
            current.conversacion.sugerencia !== dismissedSuggestion &&
            !isBusy(current.turn) &&
            !workerTask && (
              <SuggestionChip
                text={current.conversacion.sugerencia}
                onUse={() => {
                  if (current.conversacion.sugerencia) {
                    insertIntoComposer({
                      conversation: id,
                      text: current.conversacion.sugerencia,
                    });
                  }
                }}
                onDismiss={() => setDismissedSuggestion(current.conversacion.sugerencia)}
              />
            )}
          <Composer
            key={id}
            autoFocus={state.selected === id}
            locked={tui !== undefined}
            conversation={current}
            provider={provider}
            providers={state.providers}
            presets={state.presets}
            favorites={state.favorites}
            fallback={state.fallback}
            projectName={espacioName(current, state.espacios)}
            projects={projects}
            isChat={isChat}
            onNewIn={onNewIn}
            onOpenFolder={onOpenFolder}
            onMultiRun={onMultiRun}
            onPick={(agent, model, effort) => void run({ type: "set_agent", conversation: id, agent, model, effort })}
            onFavorite={(proveedor, modelo, favorito) =>
              void run({ type: "set_favorite", proveedor, modelo, favorito })
            }
            onSavePreset={(nombre) =>
              void run({
                type: "save_preset",
                nombre,
                proveedor: current.conversacion.agente,
                modelo: current.conversacion.modelo,
              })
            }
            onRemovePreset={(preset) => void run({ type: "remove_preset", preset })}
            onRefresh={() => void run({ type: "refresh_providers" })}
            disabled={!connected}
            onSend={async (text, attachments, commandSource: OrigenComando | null) =>
              run({
                type: "send_message",
                conversation: id,
                text,
                attachments,
                command_source: commandSource,
              })
            }
            canUseGoals={state.auxiliar !== null}
            onOpenGoal={() => setGoalOpen(true)}
            onSendAsGoal={async (text, attachments, commandSource: OrigenComando | null) => {
              // Primero se fija el objetivo; si el núcleo lo rechaza, `run` muestra el error y no se envía nada.
              const goal = await run({ type: "set_goal", conversation: id, texto: text, presupuesto_tokens: null });
              if (goal.type === "error") return false;
              const result = await run({
                type: "send_message",
                conversation: id,
                text,
                attachments,
                command_source: commandSource,
              });
              return result.type !== "error";
            }}
            onQueue={async (text, attachments, commandSource: OrigenComando | null) => {
              const result = await run({
                type: "queue_message",
                conversation: id,
                text,
                attachments,
                command_source: commandSource,
              });
              return result.type !== "error";
            }}
            onStop={() => void run({ type: "cancel_turn", conversation: id })}
            onMode={onMode}
            onAddRoot={onAddRoot}
            onRemoveRoot={removeRoot}
            onGitInit={(root) => void run({ type: "git_init", conversation: id, root })}
            onRepoConfig={(load) => void run({ type: "set_repo_config", conversation: id, load })}
            onWorkMode={(forma, equipo, anthill) =>
              run({ type: "set_work_mode", conversation: id, forma, equipo, anthill })
            }
            roles={state.roles}
            onEditRoles={onEditRoles}
            savedTexts={state.savedTexts}
            lastUsage={lastUsage}
            onShell={onShell}
            onOpenTui={onOpenTui}
            onNewConversation={() => void newSameConversation()}
            onRenameConversation={(title) => void run({ type: "rename_conversation", conversation: id, title })}
            onForkConversation={forkFromLastMessage}
            onFocusTitleEditing={onEditConversationTitle ? () => onEditConversationTitle(id) : undefined}
          />
        </>
      )}
    </div>
  );
}
