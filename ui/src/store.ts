// Estado de la vista: una instantánea del núcleo más sus eventos. Sin lógica de negocio.
import { mergePosts } from "./anthillBoard";
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { ArgumentosProveedor } from "./generated/ArgumentosProveedor";
import type { Avisos } from "./generated/Avisos";
import type { Concesion } from "./generated/Concesion";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { CoreEvent } from "./generated/CoreEvent";
import type { Espacio } from "./generated/Espacio";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { Hormiguero } from "./generated/Hormiguero";
import type { Mensaje } from "./generated/Mensaje";
import type { ModeloAuxiliar } from "./generated/ModeloAuxiliar";
import type { ModeloReserva } from "./generated/ModeloReserva";
import type { PendingApproval } from "./generated/PendingApproval";
import type { PostTablero } from "./generated/PostTablero";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";
import type { ServidorMcp } from "./generated/ServidorMcp";
import type { SessionInfo } from "./generated/SessionInfo";
import type { Snapshot } from "./generated/Snapshot";
import type { Tarea } from "./generated/Tarea";
import type { TareaProgramada } from "./generated/TareaProgramada";
import type { TerminalInfo } from "./generated/TerminalInfo";
import type { TextoGuardado } from "./generated/TextoGuardado";
import type { TurnState } from "./generated/TurnState";

/** Las versiones de la app (la ventana) y del núcleo, para Ajustes. */
export type Versions = { app: string; core: string };

export type Connection =
  | { status: "connecting" }
  | { status: "connected"; corePid: number; versions?: Versions }
  /** `mismatch`: el núcleo en marcha habla otra versión del protocolo. */
  | { status: "lost"; reason: string; mismatch?: boolean };

export type Thread = { messages: Mensaje[]; hasMore: boolean };

export type State = {
  connection: Connection;
  /** Último `seq` aplicado. Lo que no lo supere ya está en la instantánea. */
  seq: number;
  sessions: SessionInfo[];
  espacios: Espacio[];
  conversations: ConversationInfo[];
  grants: Concesion[];
  approvals: PendingApproval[];
  providers: ProviderInfo[];
  /** Los argumentos extra locales por proveedor, globales y de proyecto (PP-12). */
  providerArgs: ArgumentosProveedor[];
  /** Las distros de WSL, para elegir dónde se ejecuta cada CLI. */
  distrosWsl: string[];
  presets: Preset[];
  /** Los modelos favoritos, como `proveedor/modelo`. */
  favorites: string[];
  /** Los roles de worker, globales. */
  roles: Rol[];
  /** Lo que se le dice a todo orquestador. */
  orchestratorInstructions: string;
  /** Los comandos y los snippets, globales y de proyecto. */
  savedTexts: TextoGuardado[];
  terminals: TerminalInfo[];
  avisos: Avisos;
  /** Las tareas delegadas, de la más antigua a la más reciente. */
  tareas: Tarea[];
  /** Un enlace pidió mostrar esta conversación. */
  reveal: string | null;
  /** Solo las conversaciones que se han abierto. */
  threads: Record<string, Thread>;
  selected: string | null;
  closeBehavior: CloseBehavior | null;
  /** Con qué CLI y modelo se hacen los turnos auxiliares. Sin valor, no hay ninguno. */
  auxiliar: ModeloAuxiliar | null;
  /** A qué pasar cuando una CLI llega a su límite de uso. Sin valor, el turno falla. */
  fallback: ModeloReserva | null;
  /** Los multi-runs: el mismo encargo lanzado a varios agentes. */
  multiRuns: GrupoParalelo[];
  /** Si los agentes reciben las herramientas de las notas, todos y planes. */
  knowledgeTool: boolean;
  /** Un contador por proyecto que sube con cada cambio en sus notas, todos y planes. */
  knowledgeRev: Record<string, number>;
  /** Los servidores MCP del usuario, globales y de proyecto. */
  mcpServers: ServidorMcp[];
  /** Las tareas programadas. */
  scheduled: TareaProgramada[];
  /** Si el resumen y la sugerencia tras el turno están activos. */
  assist: boolean;
  /** Los hormigueros vivos. */
  hormigueros: Hormiguero[];
  /** Los tableros que se han abierto, por id de hormiguero. No vienen en la instantánea. */
  tableros: Record<string, PostTablero[]>;
  needsSnapshot: boolean;
};

export type SeqEvent = { seq: number; event: CoreEvent };

export type Action =
  | { type: "connecting" }
  | { type: "connected"; corePid: number; versions?: Versions }
  | { type: "lost"; reason: string; mismatch?: boolean }
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "events"; events: SeqEvent[] }
  | { type: "select"; conversation: string | null }
  | { type: "messages"; conversation: string; messages: Mensaje[]; hasMore: boolean }
  | { type: "older"; conversation: string; messages: Mensaje[]; hasMore: boolean }
  | { type: "board_loaded"; hormiguero: string; posts: PostTablero[] };

export const initialState: State = {
  connection: { status: "connecting" },
  seq: 0,
  sessions: [],
  espacios: [],
  conversations: [],
  grants: [],
  approvals: [],
  providers: [],
  providerArgs: [],
  distrosWsl: [],
  presets: [],
  favorites: [],
  roles: [],
  orchestratorInstructions: "",
  savedTexts: [],
  terminals: [],
  avisos: {
    escritorio: true,
    sonido: false,
    al_terminar: true,
    al_fallar: true,
    al_pedir_permiso: true,
  },
  tareas: [],
  reveal: null,
  threads: {},
  selected: null,
  closeBehavior: null,
  auxiliar: null,
  fallback: null,
  multiRuns: [],
  knowledgeTool: true,
  knowledgeRev: {},
  mcpServers: [],
  scheduled: [],
  assist: false,
  hormigueros: [],
  tableros: {},
  needsSnapshot: false,
};

function upsertMessage(thread: Thread, message: Mensaje): Thread {
  const index = thread.messages.findLastIndex((m) => m.id === message.id);
  if (index < 0) return { ...thread, messages: [...thread.messages, message] };
  const messages = thread.messages.slice();
  messages[index] = message;
  return { ...thread, messages };
}

function appendDelta(thread: Thread, id: string, part: number, text: string): Thread {
  const index = thread.messages.findLastIndex((m) => m.id === id);
  if (index < 0) return thread;
  const message = thread.messages[index];
  const target = message.partes[part];
  if (!target || (target.tipo !== "text" && target.tipo !== "thinking")) return thread;
  const partes = message.partes.slice();
  partes[part] = { ...target, texto: target.texto + text };
  const messages = thread.messages.slice();
  messages[index] = { ...message, partes };
  return { ...thread, messages };
}

function applyEvent(state: State, seq: number, event: CoreEvent): State {
  switch (event.type) {
    case "resync":
      return { ...state, needsSnapshot: true };
    case "shutting_down":
      return state;
    case "close_behavior_changed":
      return { ...state, seq, closeBehavior: event.behavior };
    case "session_output":
      return { ...state, seq };
    case "auxiliary_changed":
      return { ...state, seq, auxiliar: event.auxiliar };
    case "multi_runs_changed":
      return { ...state, seq, multiRuns: event.grupos };
    // Solo avisa: el panel del proyecto vuelve a pedir la lista cuando sube su contador.
    case "knowledge_changed":
      return {
        ...state,
        seq,
        knowledgeRev: { ...state.knowledgeRev, [event.espacio]: (state.knowledgeRev[event.espacio] ?? 0) + 1 },
      };
    case "knowledge_tool_changed":
      return { ...state, seq, knowledgeTool: event.activa };
    case "mcp_servers_changed":
      return { ...state, seq, mcpServers: event.servidores };
    case "fallback_changed":
      return { ...state, seq, fallback: event.reserva };
    case "scheduled_tasks_changed":
      return { ...state, seq, scheduled: event.tareas };
    case "session_changed": {
      const others = state.sessions.filter((s) => s.id !== event.info.id);
      return { ...state, seq, sessions: [event.info, ...others] };
    }
    case "grants_changed":
      return { ...state, seq, grants: event.grants };
    // Lo atiende la ventana, sin pasar por la interfaz.
    case "browser_request":
      return { ...state, seq };
    case "task_changed": {
      const tareas = state.tareas.filter((task) => task.id !== event.tarea.id);
      tareas.push(event.tarea);
      tareas.sort((a, b) => a.creada_ms - b.creada_ms);
      return { ...state, seq, tareas };
    }
    // La salida va directa a su terminal: no pasa por aquí para no repintar la ventana.
    case "terminal_output":
      return { ...state, seq };
    case "reveal_requested":
      return { ...state, seq, reveal: event.conversation };
    case "notices_changed":
      return { ...state, seq, avisos: event.avisos };
    case "terminal_changed": {
      const others = state.terminals.filter((t) => t.id !== event.info.id);
      return { ...state, seq, terminals: [...others, event.info] };
    }
    case "terminal_removed":
      return { ...state, seq, terminals: state.terminals.filter((t) => t.id !== event.id) };
    case "providers_changed":
      return { ...state, seq, providers: event.providers, distrosWsl: event.distros_wsl };
    case "provider_args_changed":
      return { ...state, seq, providerArgs: event.argumentos };
    case "choices_changed":
      return { ...state, seq, presets: event.presets, favorites: event.favorites };
    case "saved_texts_changed":
      return { ...state, seq, savedTexts: event.textos };
    case "roles_changed":
      return { ...state, seq, roles: event.roles, orchestratorInstructions: event.instrucciones_orquestador };
    case "approval_changed": {
      const others = state.approvals.filter((a) => a.id !== event.approval.id);
      const approvals = [...others, event.approval].sort((a, b) => (a.id < b.id ? -1 : 1));
      return { ...state, seq, approvals };
    }
    case "approval_resolved":
      return { ...state, seq, approvals: state.approvals.filter((a) => a.id !== event.id) };
    case "espacio_changed": {
      const others = state.espacios.filter((e) => e.id !== event.espacio.id);
      return { ...state, seq, espacios: [...others, event.espacio] };
    }
    case "conversation_changed": {
      const others = state.conversations.filter(
        (c) => c.conversacion.id !== event.info.conversacion.id,
      );
      return { ...state, seq, conversations: [event.info, ...others] };
    }
    case "anthill_changed": {
      // Si ya está, conserva su sitio; si no, entra al final.
      const existe = state.hormigueros.some((h) => h.id === event.hormiguero.id);
      const hormigueros = existe
        ? state.hormigueros.map((h) => (h.id === event.hormiguero.id ? event.hormiguero : h))
        : [...state.hormigueros, event.hormiguero];
      return { ...state, seq, hormigueros };
    }
    // El tablero se lee con `get_board`: el aviso solo añade a lo ya cargado, y de un tablero sin
    // cargar no se sabe nada (lo trae la próxima carga).
    case "board_posted": {
      const known = state.tableros[event.hormiguero];
      if (!known) return { ...state, seq };
      return {
        ...state,
        seq,
        tableros: { ...state.tableros, [event.hormiguero]: mergePosts(known, [event.post]) },
      };
    }
    case "conversation_removed": {
      const id = event.conversation;
      return {
        ...state,
        seq,
        conversations: state.conversations.filter((c) => c.conversacion.id !== id),
        threads: Object.fromEntries(Object.entries(state.threads).filter(([key]) => key !== id)),
        tareas: state.tareas.filter((task) => task.conversacion !== id && task.orquestador !== id),
        approvals: state.approvals.filter((approval) => approval.conversation !== id),
        selected: state.selected === id ? null : state.selected,
      };
    }
    case "message_changed": {
      const thread = state.threads[event.conversation];
      if (!thread) return { ...state, seq };
      return {
        ...state,
        seq,
        threads: { ...state.threads, [event.conversation]: upsertMessage(thread, event.message) },
      };
    }
    case "git_progress":
      return { ...state, seq };
    case "session_assist_changed":
      return { ...state, seq, assist: event.activa };
    case "part_delta": {
      const thread = state.threads[event.conversation];
      if (!thread) return { ...state, seq };
      return {
        ...state,
        seq,
        threads: {
          ...state.threads,
          [event.conversation]: appendDelta(thread, event.message, event.part, event.text),
        },
      };
    }
  }
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "connecting":
      return { ...state, connection: { status: "connecting" } };
    case "connected":
      return {
        ...state,
        connection: {
          status: "connected",
          corePid: action.corePid,
          ...(action.versions && { versions: action.versions }),
        },
      };
    case "lost":
      // Con el núcleo muerto, su Job Object ya mató los procesos. Es lo que dirá al volver a arrancar.
      return {
        ...state,
        connection: { status: "lost", reason: action.reason, ...(action.mismatch && { mismatch: true }) },
        sessions: state.sessions.filter((s) => s.state.state !== "running"),
        terminals: [],
        conversations: state.conversations.map((c) =>
          isBusy(c.turn) ? { ...c, turn: { state: "interrupted" } } : c,
        ),
      };
    case "snapshot":
      return {
        ...state,
        seq: action.snapshot.seq,
        sessions: action.snapshot.sessions.map((s) => s.info),
        espacios: action.snapshot.espacios,
        conversations: action.snapshot.conversations,
        grants: action.snapshot.grants,
        approvals: action.snapshot.approvals,
        providers: action.snapshot.providers,
        providerArgs: action.snapshot.argumentos_proveedor,
        distrosWsl: action.snapshot.distros_wsl,
        presets: action.snapshot.presets,
        favorites: action.snapshot.favorites,
        roles: action.snapshot.roles,
        orchestratorInstructions: action.snapshot.instrucciones_orquestador,
        savedTexts: action.snapshot.textos,
        terminals: action.snapshot.terminals,
        avisos: action.snapshot.avisos,
        tareas: action.snapshot.tareas,
        closeBehavior: action.snapshot.close_behavior,
        auxiliar: action.snapshot.auxiliar,
        fallback: action.snapshot.reserva,
        multiRuns: action.snapshot.grupos,
        knowledgeTool: action.snapshot.herramienta_conocimiento,
        mcpServers: action.snapshot.servidores_mcp,
        scheduled: action.snapshot.programadas,
        assist: action.snapshot.asistencia,
        hormigueros: action.snapshot.hormigueros,
        needsSnapshot: false,
      };
    case "events": {
      let next = state;
      for (const { seq, event } of action.events) {
        // `Resync` lleva 0 y siempre se aplica. Cualquier otro antiguo ya está en la instantánea.
        if (event.type === "resync" || seq > next.seq) next = applyEvent(next, seq, event);
      }
      return next;
    }
    case "select":
      return { ...state, selected: action.conversation, reveal: null };
    case "messages":
      return {
        ...state,
        threads: {
          ...state.threads,
          [action.conversation]: { messages: action.messages, hasMore: action.hasMore },
        },
      };
    case "older": {
      const thread = state.threads[action.conversation];
      if (!thread) return state;
      return {
        ...state,
        threads: {
          ...state.threads,
          [action.conversation]: {
            messages: [...action.messages, ...thread.messages],
            hasMore: action.hasMore,
          },
        },
      };
    }
    case "board_loaded": {
      const known = state.tableros[action.hormiguero] ?? [];
      return {
        ...state,
        tableros: { ...state.tableros, [action.hormiguero]: mergePosts(known, action.posts) },
      };
    }
  }
}

/** Hay un turno en marcha o esperando su carpeta. */
export function isBusy(turn: TurnState): boolean {
  return turn.state === "running" || turn.state === "queued";
}

export function hasActiveWork(state: State): boolean {
  return (
    state.sessions.some((s) => s.state.state === "running") ||
    state.terminals.some((t) => t.state.estado === "running") ||
    state.conversations.some((c) => isBusy(c.turn))
  );
}

export function approvalsOf(state: State, conversation: string | undefined): PendingApproval[] {
  return state.approvals.filter((a) => a.conversation === conversation);
}

/** La TUI abierta de una conversación. */
export function tuiOf(state: State, conversation: string | undefined): TerminalInfo | undefined {
  return state.terminals.find(
    (t) =>
      t.state.estado === "running" &&
      t.kind.tipo === "tui" &&
      t.kind.conversation === conversation,
  );
}

/** La CLI de una conversación. */
export function providerOf(
  state: State,
  conversation: ConversationInfo | undefined,
): ProviderInfo | undefined {
  return state.providers.find((provider) => provider.id === conversation?.conversacion.agente);
}

export function selectedConversation(state: State): ConversationInfo | undefined {
  return state.conversations.find((c) => c.conversacion.id === state.selected);
}
