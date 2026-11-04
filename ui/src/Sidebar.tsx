import { type Attention, attentionOf, type InboxItem, rollup } from "./attention";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import { Inbox } from "./Inbox";
import type { State } from "./store";

function dotClass(attention: Attention): string {
  switch (attention) {
    case "blocked":
      return "bg-attention";
    case "failed":
      return "bg-danger";
    case "working":
      return "bg-ink-soft animate-pulse";
    case "done":
      return "bg-ok";
    case "unknown":
      return "border border-ink-faint";
    case "idle":
      return "";
  }
}

const ATTENTION_LABEL: Record<Attention, string> = {
  blocked: "Te necesita",
  failed: "Falló",
  working: "Trabajando",
  done: "Terminó, sin ver",
  unknown: "Estado desconocido",
  idle: "En reposo",
};

function ConversationButton({
  info,
  current,
  waiting,
  attention,
  worker,
  onSelect,
}: {
  info: ConversationInfo;
  current: boolean;
  waiting: boolean;
  attention: Attention;
  /** El nombre de su CLI, si es el hilo de un worker. */
  worker?: string;
  onSelect: () => void;
}) {
  // Ámbar solo para lo que requiere atención.
  const dot = dotClass(attention);
  return (
    <button
      type="button"
      data-testid="conversation"
      data-turn={info.turn.state}
      data-waiting={waiting}
      data-attention={attention}
      data-worker={worker !== undefined}
      title={worker ? `Worker · ${worker} · ${ATTENTION_LABEL[attention]}` : ATTENTION_LABEL[attention]}
      aria-current={current}
      onClick={onSelect}
      className={`flex w-full items-center gap-2 rounded-control py-1.5 pr-3 text-left text-[13px] hover:bg-hover aria-[current=true]:bg-raised ${worker ? "pl-11 text-ink-soft" : "pl-7"}`}
    >
      {worker && <span className="sr-only">Worker de {worker}: </span>}
      <span className="min-w-0 flex-1 truncate">{info.conversacion.titulo}</span>
      {dot && <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />}
    </button>
  );
}

export function Sidebar({
  state,
  inbox,
  onAllow,
  onDeny,
  onDismiss,
  onNew,
  onNewIn,
  onSelect,
  onForgetClose,
  onSettings,
}: {
  state: State;
  inbox: InboxItem[];
  onAllow: (approval: string) => void;
  onDeny: (approval: string) => void;
  onDismiss: (conversation: string) => void;
  onNew: () => void;
  /** Empieza una conversación en ese proyecto. */
  onNewIn: (espacio: Espacio) => void;
  onSelect: (id: string) => void;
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
      <Inbox
        items={inbox}
        disabled={!connected}
        onOpen={onSelect}
        onAllow={onAllow}
        onDeny={onDeny}
        onDismiss={onDismiss}
      />
      <nav aria-label="Conversaciones" className="min-h-0 flex-1 overflow-y-auto px-2">
        {espacios.map((espacio) => {
          const conversations = state.conversations.filter(
            (c) => c.conversacion.espacio === espacio.id,
          );
          if (conversations.length === 0) return null;
          const worst = rollup(conversations.map((info) => attentionOf(info, state.approvals)));
          // Los workers van debajo de su orquestador.
          const known = new Set(conversations.map((info) => info.conversacion.id));
          const orchestratorOf = (info: ConversationInfo) =>
            state.tareas.find((task) => task.id === info.conversacion.tarea)?.orquestador;
          const top = conversations.filter((info) => {
            const orchestrator = orchestratorOf(info);
            return !orchestrator || !known.has(orchestrator);
          });
          const button = (info: ConversationInfo, worker?: string) => (
            <ConversationButton
              key={info.conversacion.id}
              info={info}
              current={info.conversacion.id === state.selected}
              waiting={state.approvals.some((a) => a.conversation === info.conversacion.id)}
              attention={attentionOf(info, state.approvals)}
              worker={worker}
              onSelect={() => onSelect(info.conversacion.id)}
            />
          );
          return (
            <section key={espacio.id} className="mb-3">
              <div className="group flex items-center pr-1">
                <h2
                  className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1 text-[13px] font-medium"
                  title={espacio.carpeta_identidad ?? undefined}
                >
                  <span className="min-w-0 flex-1 truncate">{espacio.nombre}</span>
                  <span
                    data-testid="espacio-state"
                    data-attention={worst}
                    aria-label={ATTENTION_LABEL[worst]}
                    className={`size-2 shrink-0 rounded-full ${dotClass(worst)}`}
                  />
                </h2>
                <button
                  type="button"
                  data-testid="project-new"
                  data-project={espacio.id}
                  disabled={!connected}
                  aria-label={`Nueva conversación en ${espacio.nombre}`}
                  title="Nueva conversación en este proyecto"
                  onClick={() => onNewIn(espacio)}
                  className="flex size-6 shrink-0 items-center justify-center rounded-control text-ink-soft opacity-0 hover:bg-hover hover:text-ink focus-visible:opacity-100 disabled:opacity-0 group-hover:opacity-100"
                >
                  <span aria-hidden>+</span>
                </button>
              </div>
              {top.map((info) => [
                button(info),
                ...conversations
                  .filter((worker) => orchestratorOf(worker) === info.conversacion.id)
                  .map((worker) =>
                    button(
                      worker,
                      state.providers.find((p) => p.id === worker.conversacion.agente)?.nombre ??
                        worker.conversacion.agente,
                    ),
                  ),
              ])}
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
