import type { ConversationInfo } from "./generated/ConversationInfo";
import type { TurnState } from "./generated/TurnState";
import { hasActiveWork, type State } from "./store";

function dotClass(turn: TurnState): string {
  switch (turn.state) {
    case "running":
      return "bg-ink-soft animate-pulse";
    case "queued":
      return "bg-ink-faint";
    case "failed":
      return "bg-danger";
    case "waiting_decision":
    case "interrupted":
      return "bg-attention";
    default:
      return "";
  }
}

function ConversationButton({
  info,
  current,
  waiting,
  onSelect,
}: {
  info: ConversationInfo;
  current: boolean;
  waiting: boolean;
  onSelect: () => void;
}) {
  // Ámbar solo para lo que requiere atención.
  const dot = waiting ? "bg-attention" : dotClass(info.turn);
  return (
    <button
      type="button"
      data-testid="conversation"
      data-turn={info.turn.state}
      data-waiting={waiting}
      aria-current={current}
      onClick={onSelect}
      className="flex w-full items-center gap-2 rounded-control py-1.5 pr-3 pl-7 text-left text-[13px] hover:bg-hover aria-[current=true]:bg-raised"
    >
      <span className="min-w-0 flex-1 truncate">{info.conversacion.titulo}</span>
      {dot && <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />}
    </button>
  );
}

export function Sidebar({
  state,
  onNew,
  onSelect,
  onStopAll,
  onForgetClose,
  onSettings,
}: {
  state: State;
  onNew: () => void;
  onSelect: (id: string) => void;
  onStopAll: () => void;
  onForgetClose: () => void;
  onSettings: () => void;
}) {
  const connected = state.connection.status === "connected";
  const espacios = [...state.espacios].sort((a, b) => a.nombre.localeCompare(b.nombre));
  return (
    <aside className="flex w-[272px] shrink-0 flex-col border-r border-line bg-sidebar/70">
      <header className="p-3">
        <h1 className="px-1 pb-3 text-[13px] font-medium">AgentForge</h1>
        <button
          type="button"
          data-testid="new-conversation"
          disabled={!connected}
          onClick={onNew}
          className="w-full rounded-control border border-line-strong px-3 py-2 text-left text-[13px] font-medium hover:bg-hover disabled:opacity-50"
        >
          + Nueva conversación
        </button>
      </header>
      <nav aria-label="Conversaciones" className="min-h-0 flex-1 overflow-y-auto px-2">
        {espacios.map((espacio) => {
          const conversations = state.conversations.filter(
            (c) => c.conversacion.espacio === espacio.id,
          );
          if (conversations.length === 0) return null;
          return (
            <section key={espacio.id} className="mb-3">
              <h2
                className="truncate px-3 py-1 text-[13px] font-medium"
                title={espacio.carpeta_identidad ?? undefined}
              >
                {espacio.nombre}
              </h2>
              {conversations.map((info) => (
                <ConversationButton
                  key={info.conversacion.id}
                  info={info}
                  current={info.conversacion.id === state.selected}
                  waiting={state.approvals.some((a) => a.conversation === info.conversacion.id)}
                  onSelect={() => onSelect(info.conversacion.id)}
                />
              ))}
            </section>
          );
        })}
      </nav>
      <footer className="space-y-2 border-t border-line p-3">
        <button
          type="button"
          data-testid="open-settings"
          onClick={onSettings}
          className="w-full rounded-control px-2 py-1.5 text-left text-[13px] hover:bg-hover"
        >
          Ajustes
        </button>
        <p
          className="flex items-center gap-2 text-xs text-ink-soft"
          data-testid="connection"
          data-core-pid={state.connection.status === "connected" ? state.connection.corePid : undefined}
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
        {hasActiveWork(state) && (
          <button
            type="button"
            data-testid="stop-all"
            disabled={!connected}
            onClick={onStopAll}
            className="w-full rounded-control border border-line-strong bg-raised px-3 py-1.5 text-[13px] font-medium hover:bg-hover disabled:opacity-50"
          >
            Detener todo
          </button>
        )}
        {state.closeBehavior && (
          <button
            type="button"
            data-testid="forget-close"
            onClick={onForgetClose}
            className="w-full text-xs text-ink-faint underline"
          >
            Volver a preguntar al cerrar
          </button>
        )}
      </footer>
    </aside>
  );
}
