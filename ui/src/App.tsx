import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ApprovalCard } from "./ApprovalCard";
import { Composer } from "./Composer";
import { closeWindow, connect, pickFolder, send } from "./core";
import { providerNotice } from "./picker";
import type { BridgeEvent } from "./generated/BridgeEvent";
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { Command } from "./generated/Command";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { TurnState } from "./generated/TurnState";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";
import {
  approvalsOf,
  hasActiveWork,
  initialState,
  isBusy,
  providerOf,
  reducer,
  type SeqEvent,
  selectedConversation,
} from "./store";
import { RootsContext, Transcript } from "./Transcript";

const PAGE = 100;
/** Las deltas se agrupan: un render por tanda, no uno por trozo. */
const BATCH_MS = 16;

const button =
  "rounded-control border border-line-strong bg-raised px-3 py-1.5 text-[13px] font-medium hover:bg-hover disabled:opacity-50";

function turnMessage(turn: TurnState, agent: string): string | null {
  switch (turn.state) {
    case "failed":
      return turn.message;
    case "interrupted":
      return `El núcleo se cerró durante este turno. Puedes seguir: ${agent} retoma la conversación.`;
    case "waiting_decision":
      return `${agent} dejó de esperar tu respuesta. Responde a la tarjeta para seguir.`;
    default:
      return null;
  }
}

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [closing, setClosing] = useState(false);
  const [remember, setRemember] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [confirmFull, setConfirmFull] = useState(false);

  // La petición de cierre llega por un canal que se crea una vez: lee siempre el estado actual.
  const latest = useRef(state);
  latest.current = state;

  const run = useCallback(async (command: Command) => {
    const result = await send(command);
    setCommandError(result.type === "error" ? result.message : null);
    return result;
  }, []);

  const refresh = useCallback(async () => {
    const result = await send({ type: "get_snapshot" });
    if (result.type === "snapshot") dispatch({ type: "snapshot", snapshot: result.snapshot });
  }, []);

  const loadThread = useCallback(async (conversation: string) => {
    const result = await send({ type: "get_messages", conversation, before: null, limit: PAGE });
    if (result.type === "messages") {
      dispatch({
        type: "messages",
        conversation,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  }, []);

  const closeAccordingTo = useCallback(async (behavior: CloseBehavior) => {
    if (behavior === "stop_all") await send({ type: "shutdown" });
    await closeWindow();
  }, []);

  const onCloseRequested = useCallback(() => {
    const current = latest.current;
    if (current.connection.status !== "connected") {
      void closeWindow();
    } else if (!hasActiveWork(current)) {
      void closeAccordingTo("stop_all");
    } else if (current.closeBehavior) {
      void closeAccordingTo(current.closeBehavior);
    } else {
      setClosing(true);
    }
  }, [closeAccordingTo]);

  const pending = useRef<SeqEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushEvents = useCallback(() => {
    timer.current = null;
    const events = pending.current;
    pending.current = [];
    if (events.length > 0) dispatch({ type: "events", events });
  }, []);

  const onEvent = useCallback(
    (event: BridgeEvent) => {
      switch (event.type) {
        case "server":
          if (event.message.kind === "event") {
            pending.current.push({ seq: event.message.seq, event: event.message.event });
            timer.current ??= setTimeout(flushEvents, BATCH_MS);
          }
          break;
        case "core_lost":
          flushEvents();
          dispatch({ type: "lost", reason: event.reason });
          break;
        case "close_requested":
          onCloseRequested();
          break;
      }
    },
    [flushEvents, onCloseRequested],
  );

  const start = useCallback(async () => {
    dispatch({ type: "connecting" });
    try {
      const corePid = await connect(onEvent);
      dispatch({ type: "connected", corePid });
      await refresh();
      const selected = latest.current.selected;
      if (selected) await loadThread(selected);
      performance.mark("core-connected");
    } catch (error) {
      dispatch({ type: "lost", reason: String(error) });
    }
  }, [loadThread, onEvent, refresh]);

  const started = useRef(false);
  useEffect(() => {
    // StrictMode ejecuta los efectos dos veces en desarrollo: solo debe haber una conexión.
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(() => {
    if (!state.needsSnapshot) return;
    void refresh();
    if (state.selected) void loadThread(state.selected);
  }, [state.needsSnapshot, state.selected, refresh, loadThread]);

  const current = selectedConversation(state);
  const selectedId = current?.conversacion.id;
  const running = current?.turn.state === "running";

  // Al abrir una conversación, y al terminar su turno: lo guardado es la versión definitiva.
  useEffect(() => {
    if (selectedId && !running) void loadThread(selectedId);
  }, [selectedId, running, loadThread]);

  // Con un turno en curso, al abrirla también hay que traer lo que ya llegó.
  const thread = selectedId ? state.threads[selectedId] : undefined;
  const threadLoaded = thread !== undefined;
  useEffect(() => {
    if (selectedId && running && !threadLoaded) void loadThread(selectedId);
  }, [selectedId, running, threadLoaded, loadThread]);

  const select = useCallback((conversation: string) => {
    setCommandError(null);
    setSettings(false);
    dispatch({ type: "select", conversation });
  }, []);

  // Al abrir la ventana, se vuelve a la conversación más reciente.
  const newest = state.conversations[0]?.conversacion.id;
  useEffect(() => {
    if (!state.selected && newest) select(newest);
  }, [state.selected, newest, select]);

  const newConversation = async () => {
    const folder = await pickFolder();
    if (!folder) return;
    const result = await run({ type: "create_conversation", folder });
    if (result.type === "conversation") select(result.info.conversacion.id);
  };

  const loadOlder = async () => {
    if (!selectedId) return;
    const before = state.threads[selectedId]?.messages[0]?.id ?? null;
    const result = await send({
      type: "get_messages",
      conversation: selectedId,
      before,
      limit: PAGE,
    });
    if (result.type === "messages") {
      dispatch({
        type: "older",
        conversation: selectedId,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  };

  const chooseClose = async (behavior: CloseBehavior) => {
    setClosing(false);
    if (remember) await send({ type: "set_close_behavior", behavior });
    await closeAccordingTo(behavior);
  };

  const changeMode = (mode: ModoPermisos) => {
    if (!selectedId) return;
    if (mode === "acceso_total") {
      setConfirmFull(true);
      return;
    }
    void run({ type: "set_mode", conversation: selectedId, mode, confirmed: false });
  };

  const addRoot = async () => {
    if (!selectedId) return;
    const folder = await pickFolder(true);
    if (folder) void run({ type: "add_root", conversation: selectedId, folder });
  };

  const connected = state.connection.status === "connected";
  const pendingApprovals = approvalsOf(state, selectedId);
  const provider = providerOf(state, current);
  const agentName = provider?.nombre ?? "La CLI";
  const problem = current ? turnMessage(current.turn, agentName) : null;
  const notice = providerNotice(provider);
  const firstRoot = current?.conversacion.raices[0];
  const removeRoot = useCallback(
    (root: string) => {
      if (selectedId) void run({ type: "remove_root", conversation: selectedId, root });
    },
    [run, selectedId],
  );
  const rootIds = current?.conversacion.raices.map((root) => root.id).join("|") ?? "";
  const locked = !connected || !current || isBusy(current.turn);
  const roots = useMemo(
    () => ({ roots: rootIds.split("|"), locked, onRemove: removeRoot }),
    [rootIds, locked, removeRoot],
  );

  return (
    <div className="flex h-full bg-canvas">
      <Sidebar
        state={state}
        onNew={() => void newConversation()}
        onSelect={select}
        onStopAll={() => void run({ type: "stop_all" })}
        onForgetClose={() => void run({ type: "set_close_behavior", behavior: null })}
        onSettings={() => setSettings(true)}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        {state.connection.status === "lost" && (
          <div
            role="alert"
            data-testid="core-lost"
            className="m-4 mb-0 flex items-center justify-between gap-4 rounded-card border border-danger/40 bg-surface p-4"
          >
            <div>
              <p className="font-medium text-danger">El núcleo se cerró</p>
              <p className="text-[13px] text-ink-soft">
                Los turnos en curso se detuvieron con él. Motivo: {state.connection.reason}.
              </p>
            </div>
            <button type="button" className={button} data-testid="restart-core" onClick={() => void start()}>
              Arrancar el núcleo
            </button>
          </div>
        )}
        {commandError && (
          <p role="alert" className="m-4 mb-0 text-[13px] text-danger" data-testid="command-error">
            {commandError}
          </p>
        )}

        {settings ? (
          <Settings
            grants={state.grants}
            providers={state.providers}
            disabled={!connected}
            run={(command) => void run(command)}
            onClose={() => setSettings(false)}
          />
        ) : current ? (
          <>
            <header className="flex h-11 shrink-0 items-center border-b border-line px-5">
              <h2 className="truncate text-[13px] font-medium" data-testid="title">
                {current.conversacion.titulo}
              </h2>
            </header>
            <RootsContext.Provider value={roots}>
              <Transcript thread={thread} running={running} onLoadOlder={() => void loadOlder()} />
            </RootsContext.Provider>
            {current.turn.state === "queued" && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <div
                  role="status"
                  data-testid="turn-queued"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span className="min-w-0 break-words">{current.turn.reason}</span>
                  {current.turn.can_use_worktree && (
                    <button
                      type="button"
                      className={button}
                      data-testid="use-worktree"
                      disabled={!connected}
                      title="Empieza desde el último commit: no incluye los cambios sin confirmar."
                      onClick={() =>
                        void run({ type: "use_worktree", conversation: current.conversacion.id })
                      }
                    >
                      Usar un worktree
                    </button>
                  )}
                </div>
              </div>
            )}
            {firstRoot?.estado_config === "sin_cargar" && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <div
                  role="status"
                  data-testid="repo-config-notice"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span className="min-w-0">
                    Este repositorio tiene {firstRoot.elementos_config.join(", ")}: ¿cargarlos? Hasta
                    entonces no se ejecuta nada de eso, y sus instrucciones llegan igualmente.
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      className={button}
                      data-testid="repo-config-skip"
                      disabled={!connected}
                      onClick={() =>
                        void run({
                          type: "set_repo_config",
                          conversation: current.conversacion.id,
                          load: false,
                        })
                      }
                    >
                      No cargar
                    </button>
                    <button
                      type="button"
                      className={button}
                      data-testid="repo-config-load"
                      disabled={!connected}
                      onClick={() =>
                        void run({
                          type: "set_repo_config",
                          conversation: current.conversacion.id,
                          load: true,
                        })
                      }
                    >
                      Cargar
                    </button>
                  </span>
                </div>
              </div>
            )}
            {provider?.aviso && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <p
                  role="status"
                  data-testid="agent-warning"
                  className="flex gap-2 rounded-control border border-attention-line bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  <span aria-hidden className="text-attention">
                    ⚠
                  </span>
                  {provider.aviso}
                </p>
              </div>
            )}
            {notice && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <p
                  role="status"
                  data-testid="provider-notice"
                  className="rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  {notice}
                </p>
              </div>
            )}
            {problem && (
              <div className="mx-auto w-full max-w-[760px] px-6 pb-2">
                <p
                  role="alert"
                  data-testid="turn-problem"
                  className="rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink-soft"
                >
                  {problem}
                </p>
              </div>
            )}
            <ApprovalCard
              key={pendingApprovals[0]?.id}
              approvals={pendingApprovals}
              agentName={agentName}
              disabled={!connected}
              onResolve={(approvals, decision) =>
                void run({ type: "resolve_approval", approvals, decision })
              }
            />
            <Composer
              key={current.conversacion.id}
              conversation={current}
              provider={provider}
              providers={state.providers}
              presets={state.presets}
              favorites={state.favorites}
              onPick={(agent, model) =>
                void run({ type: "set_agent", conversation: current.conversacion.id, agent, model })
              }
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
              onSend={(text) =>
                void run({ type: "send_message", conversation: current.conversacion.id, text })
              }
              onStop={() =>
                void run({ type: "cancel_turn", conversation: current.conversacion.id })
              }
              onMode={changeMode}
              onAddRoot={() => void addRoot()}
              onRemoveRoot={removeRoot}
              onGitInit={(root) =>
                void run({ type: "git_init", conversation: current.conversacion.id, root })
              }
              onRepoConfig={(load) =>
                void run({ type: "set_repo_config", conversation: current.conversacion.id, load })
              }
            />
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-center" data-testid="empty">
            <div>
              <p className="text-[30px] font-medium">
                {state.connection.status === "connecting"
                  ? "Conectando con el núcleo…"
                  : "¿En qué carpeta trabajamos?"}
              </p>
              {connected && (
                <button
                  type="button"
                  className={`${button} mt-6`}
                  data-testid="open-folder"
                  onClick={() => void newConversation()}
                >
                  Abrir una carpeta
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {confirmFull && selectedId && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="full-title"
            data-testid="full-access-dialog"
            className="w-full max-w-md rounded-card border border-line-strong bg-raised p-6"
          >
            <h2 id="full-title" className="text-[15px] font-medium">
              ¿Dar acceso total en esta conversación?
            </h2>
            <p className="mt-2 text-ink-soft">
              {provider?.modos.find((mode) => mode.modo === "acceso_total")?.descripcion ??
                `${agentName} podrá escribir y ejecutar cualquier cosa sin preguntar.`}{" "}
              No se guarda como predeterminado.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                className={button}
                data-testid="full-access-cancel"
                onClick={() => setConfirmFull(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={button}
                data-testid="full-access-confirm"
                onClick={() => {
                  setConfirmFull(false);
                  void run({
                    type: "set_mode",
                    conversation: selectedId,
                    mode: "acceso_total",
                    confirmed: true,
                  });
                }}
              >
                Dar acceso total
              </button>
            </div>
          </div>
        </div>
      )}

      {closing && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="close-title"
            data-testid="close-dialog"
            className="w-full max-w-md rounded-card border border-line-strong bg-raised p-6"
          >
            <h2 id="close-title" className="text-[15px] font-medium">
              Hay trabajo en curso
            </h2>
            <p className="mt-2 text-ink-soft">
              Puede seguir en segundo plano aunque cierres la ventana. Al volver a abrirla, lo
              encontrarás aquí.
            </p>
            <label className="mt-4 flex items-center gap-2 text-[13px] text-ink-soft">
              <input
                type="checkbox"
                data-testid="remember"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Recordar mi elección
            </label>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button type="button" className={button} onClick={() => setClosing(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className={button}
                data-testid="close-stop"
                onClick={() => void chooseClose("stop_all")}
              >
                Detener todo
              </button>
              <button
                type="button"
                autoFocus
                className={button}
                data-testid="close-keep"
                onClick={() => void chooseClose("keep_running")}
              >
                Seguir en segundo plano
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
