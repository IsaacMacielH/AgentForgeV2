// Estado de la vista: una instantánea del núcleo más sus eventos. Sin lógica de negocio.
import type { CloseBehavior } from "./generated/CloseBehavior";
import type { CoreEvent } from "./generated/CoreEvent";
import type { OutputLine } from "./generated/OutputLine";
import type { SessionInfo } from "./generated/SessionInfo";
import type { Snapshot } from "./generated/Snapshot";

export const MAX_LINES = 1000;

export type Connection =
  | { status: "connecting" }
  | { status: "connected"; corePid: number }
  | { status: "lost"; reason: string };

export type ViewSession = { info: SessionInfo; lines: OutputLine[] };

export type State = {
  connection: Connection;
  /** Último `seq` aplicado. Lo que no lo supere ya está en la instantánea. */
  seq: number;
  /** El orden es el del núcleo: la sesión más reciente, primero. */
  sessions: ViewSession[];
  closeBehavior: CloseBehavior | null;
  needsSnapshot: boolean;
};

export type Action =
  | { type: "connecting" }
  | { type: "connected"; corePid: number }
  | { type: "lost"; reason: string }
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "event"; seq: number; event: CoreEvent };

export const initialState: State = {
  connection: { status: "connecting" },
  seq: 0,
  sessions: [],
  closeBehavior: null,
  needsSnapshot: false,
};

function applyEvent(state: State, seq: number, event: CoreEvent): State {
  switch (event.type) {
    case "resync":
      return { ...state, needsSnapshot: true };
    case "shutting_down":
      return state;
    case "close_behavior_changed":
      return { ...state, seq, closeBehavior: event.behavior };
    case "session_changed": {
      const known = state.sessions.some((s) => s.info.id === event.info.id);
      const sessions = known
        ? state.sessions.map((s) => (s.info.id === event.info.id ? { ...s, info: event.info } : s))
        : [{ info: event.info, lines: [] }, ...state.sessions];
      return { ...state, seq, sessions };
    }
    case "session_output": {
      const sessions = state.sessions.map((s) =>
        s.info.id === event.session
          ? { ...s, lines: [...s.lines, event.line].slice(-MAX_LINES) }
          : s,
      );
      return { ...state, seq, sessions };
    }
  }
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "connecting":
      return { ...state, connection: { status: "connecting" } };
    case "connected":
      return { ...state, connection: { status: "connected", corePid: action.corePid } };
    case "lost":
      // Con el núcleo muerto, su Job Object ya mató las sesiones. Es lo que dirá al volver a arrancar.
      return {
        ...state,
        connection: { status: "lost", reason: action.reason },
        sessions: state.sessions.map((s) =>
          s.info.state.state === "running"
            ? { ...s, info: { ...s.info, state: { state: "interrupted" }, pid: null } }
            : s,
        ),
      };
    case "snapshot":
      return {
        ...state,
        seq: action.snapshot.seq,
        sessions: action.snapshot.sessions.map((s) => ({ info: s.info, lines: s.lines })),
        closeBehavior: action.snapshot.close_behavior,
        needsSnapshot: false,
      };
    case "event":
      // `Resync` lleva 0 y siempre se aplica. Cualquier otro antiguo ya está en la instantánea.
      if (action.event.type !== "resync" && action.seq <= state.seq) return state;
      return applyEvent(state, action.seq, action.event);
  }
}

export function hasActiveSessions(state: State): boolean {
  return state.sessions.some((s) => s.info.state.state === "running");
}
