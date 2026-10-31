import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { closeWindow, connect, send } from "./core";
import type { BridgeEvent } from "./generated/BridgeEvent";
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { Command } from "./generated/Command";
import type { SessionState } from "./generated/SessionState";
import { hasActiveSessions, initialState, reducer, type ViewSession } from "./store";

const SCENARIOS = ["ticker", "multi-turn-stdin", "streaming", "crash", "hang"];

function stateLabel(state: SessionState): string {
  switch (state.state) {
    case "running":
      return "Activa";
    case "finished":
      return "Terminada";
    case "stopped":
      return "Detenida";
    case "interrupted":
      return "Interrumpida: el núcleo se cerró";
    case "failed":
      return `Falló, código ${state.exit_code ?? "desconocido"}`;
  }
}

const button =
  "rounded-control border border-line-strong bg-raised px-3 py-1.5 text-[13px] font-medium hover:bg-hover disabled:opacity-50";

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [selected, setSelected] = useState<string | null>(null);
  const [scenario, setScenario] = useState("ticker");
  const [input, setInput] = useState("");
  const [closing, setClosing] = useState(false);
  const [remember, setRemember] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);

  // La petición de cierre llega por un canal que se crea una vez: lee siempre el estado actual.
  const latest = useRef(state);
  latest.current = state;

  const run = useCallback(async (command: Command) => {
    const result = await send(command);
    if (result.type === "error") setCommandError(result.message);
    else setCommandError(null);
    return result;
  }, []);

  const refresh = useCallback(async () => {
    const result = await send({ type: "get_snapshot" });
    if (result.type === "snapshot") dispatch({ type: "snapshot", snapshot: result.snapshot });
  }, []);

  const closeAccordingTo = useCallback(async (behavior: CloseBehavior) => {
    if (behavior === "stop_all") await send({ type: "shutdown" });
    await closeWindow();
  }, []);

  const onCloseRequested = useCallback(() => {
    const current = latest.current;
    if (current.connection.status !== "connected") {
      void closeWindow();
    } else if (!hasActiveSessions(current)) {
      void closeAccordingTo("stop_all");
    } else if (current.closeBehavior) {
      void closeAccordingTo(current.closeBehavior);
    } else {
      setClosing(true);
    }
  }, [closeAccordingTo]);

  const onEvent = useCallback(
    (event: BridgeEvent) => {
      switch (event.type) {
        case "server":
          if (event.message.kind === "event") {
            dispatch({ type: "event", seq: event.message.seq, event: event.message.event });
          }
          break;
        case "core_lost":
          dispatch({ type: "lost", reason: event.reason });
          break;
        case "close_requested":
          onCloseRequested();
          break;
      }
    },
    [onCloseRequested],
  );

  const start = useCallback(async () => {
    dispatch({ type: "connecting" });
    try {
      const corePid = await connect(onEvent);
      dispatch({ type: "connected", corePid });
      await refresh();
      performance.mark("core-connected");
    } catch (error) {
      dispatch({ type: "lost", reason: String(error) });
    }
  }, [onEvent, refresh]);

  const current: ViewSession | undefined =
    state.sessions.find((s) => s.info.id === selected) ?? state.sessions[0];
  // Sigue el final de la salida, salvo que el usuario haya subido.
  const output = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const shownLines = current?.lines;
  useEffect(() => {
    const element = output.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [shownLines]);

  const started = useRef(false);
  useEffect(() => {
    // StrictMode ejecuta los efectos dos veces en desarrollo: solo debe haber una conexión.
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(() => {
    if (state.needsSnapshot) void refresh();
  }, [state.needsSnapshot, refresh]);

  const chooseClose = async (behavior: CloseBehavior) => {
    setClosing(false);
    if (remember) await send({ type: "set_close_behavior", behavior });
    await closeAccordingTo(behavior);
  };

  const connected = state.connection.status === "connected";
  const running = current?.info.state.state === "running";

  return (
    <div className="flex h-full bg-canvas">
      <aside className="flex w-[272px] shrink-0 flex-col border-r border-line bg-sidebar/70">
        <header className="p-4">
          <h1 className="text-[13px] font-medium">AgentForge</h1>
          <p className="mt-1 flex items-center gap-2 text-xs text-ink-soft" data-testid="connection"
            data-core-pid={connected && state.connection.status === "connected" ? state.connection.corePid : undefined}
          >
            <span
              aria-hidden
              className={`size-2 rounded-full ${
                connected ? "bg-ok" : state.connection.status === "lost" ? "bg-danger" : "bg-attention"
              }`}
            />
            {connected && "Conectado al núcleo"}
            {state.connection.status === "connecting" && "Conectando con el núcleo…"}
            {state.connection.status === "lost" && "Sin núcleo"}
          </p>
        </header>
        <nav aria-label="Sesiones" className="min-h-0 flex-1 overflow-y-auto px-2">
          {state.sessions.map((session) => (
            <button
              key={session.info.id}
              type="button"
              data-testid="session"
              data-session-state={session.info.state.state}
              aria-current={session.info.id === current?.info.id}
              onClick={() => setSelected(session.info.id)}
              className="mb-1 block w-full rounded-control px-3 py-2 text-left hover:bg-hover aria-[current=true]:bg-raised"
            >
              <span className="block text-[13px] font-medium">{session.info.scenario}</span>
              <span className="block text-xs text-ink-faint">{stateLabel(session.info.state)}</span>
            </button>
          ))}
        </nav>
        <footer className="space-y-2 border-t border-line p-3">
          <div className="flex gap-2">
            <label className="sr-only" htmlFor="scenario">
              Escenario
            </label>
            <select
              id="scenario"
              value={scenario}
              onChange={(event) => setScenario(event.target.value)}
              className="min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-2 text-[13px]"
            >
              {SCENARIOS.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <button
              type="button"
              className={button}
              disabled={!connected}
              data-testid="start"
              onClick={() => void run({ type: "start_session", scenario })}
            >
              Iniciar
            </button>
          </div>
          <button
            type="button"
            className={`${button} w-full`}
            disabled={!connected || !hasActiveSessions(state)}
            data-testid="stop-all"
            onClick={() => void run({ type: "stop_all" })}
          >
            Detener todo
          </button>
          {state.closeBehavior && (
            <button
              type="button"
              className="w-full text-xs text-ink-faint underline"
              data-testid="forget-close"
              onClick={() => void run({ type: "set_close_behavior", behavior: null })}
            >
              Volver a preguntar al cerrar
            </button>
          )}
        </footer>
      </aside>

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
                Las sesiones activas se detuvieron con él. Motivo: {state.connection.reason}.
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

        {current ? (
          <>
            <header className="flex items-center justify-between gap-4 border-b border-line bg-strip px-4 py-3">
              <div className="min-w-0">
                <h2 className="truncate text-[13px] font-medium">{current.info.scenario}</h2>
                <p className="text-xs text-ink-faint" data-testid="session-detail">
                  {stateLabel(current.info.state)}
                  {current.info.pid !== null && ` · proceso ${current.info.pid}`}
                </p>
              </div>
              <button
                type="button"
                className={button}
                disabled={!connected || !running}
                data-testid="stop"
                onClick={() => void run({ type: "stop_session", session: current.info.id })}
              >
                Detener
              </button>
            </header>
            <div
              data-testid="output"
              ref={output}
              onScroll={(event) => {
                const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
                following.current = scrollHeight - scrollTop - clientHeight < 24;
              }}
              className="min-h-0 flex-1 overflow-y-auto p-4 font-mono text-[12.5px] whitespace-pre-wrap break-words"
            >
              {current.lines.map((line) => (
                <div key={line.seq} className={line.stream === "stderr" ? "text-attention" : "text-ink-soft"}>
                  {line.text}
                </div>
              ))}
            </div>
            <form
              className="flex gap-2 border-t border-line p-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!input) return;
                void run({ type: "send_input", session: current.info.id, text: input });
                setInput("");
              }}
            >
              <label className="sr-only" htmlFor="input">
                Escribir a la sesión
              </label>
              <input
                id="input"
                value={input}
                disabled={!connected || !running}
                data-testid="input"
                onChange={(event) => setInput(event.target.value)}
                placeholder={running ? "Escribe a la sesión" : "La sesión no está activa"}
                className="min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 py-1.5 placeholder:text-ink-faint disabled:opacity-50"
              />
              <button type="submit" className={button} disabled={!connected || !running || !input}>
                Enviar
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-center" data-testid="empty">
            <div>
              <p className="text-[15px]">
                {state.connection.status === "connecting" ? "Conectando con el núcleo…" : "No hay sesiones"}
              </p>
              {connected && (
                <p className="mt-1 text-[13px] text-ink-faint">
                  Inicia una sesión de prueba desde la barra lateral.
                </p>
              )}
            </div>
          </div>
        )}
      </main>

      {closing && (
        <div className="fixed inset-0 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="close-title"
            data-testid="close-dialog"
            className="w-full max-w-md rounded-card border border-line-strong bg-raised p-6"
          >
            <h2 id="close-title" className="text-[15px] font-medium">
              Hay sesiones activas
            </h2>
            <p className="mt-2 text-ink-soft">
              Pueden seguir en segundo plano aunque cierres la ventana. Al volver a abrirla, las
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
