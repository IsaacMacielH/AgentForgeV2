import { describe, expect, it } from "vitest";
import type { OutputLine } from "./generated/OutputLine";
import type { SessionInfo } from "./generated/SessionInfo";
import type { Snapshot } from "./generated/Snapshot";
import { hasActiveSessions, initialState, MAX_LINES, reducer, type State } from "./store";

const info = (id: string, running = true): SessionInfo => ({
  id,
  scenario: "ticker",
  state: running ? { state: "running" } : { state: "stopped" },
  pid: running ? 42 : null,
  started_at_ms: 1,
  ended_at_ms: null,
});
const line = (seq: number, text = `l${seq}`): OutputLine => ({ seq, stream: "stdout", text });
const snapshot = (seq: number, ...lines: OutputLine[]): Snapshot => ({
  seq,
  sessions: [{ info: info("s1"), lines }],
  close_behavior: null,
});
const withSnapshot = (seq: number, ...lines: OutputLine[]): State =>
  reducer(initialState, { type: "snapshot", snapshot: snapshot(seq, ...lines) });
const output = (seq: number) =>
  ({
    type: "event",
    seq,
    event: { type: "session_output", session: "s1", line: line(seq) },
  }) as const;

describe("instantánea y eventos", () => {
  it("la instantánea sustituye el estado", () => {
    const state = withSnapshot(5, line(5));
    expect(state.seq).toBe(5);
    expect(state.sessions[0].lines).toHaveLength(1);
  });

  it("descarta los eventos que ya están en la instantánea", () => {
    const state = reducer(withSnapshot(5, line(5)), output(5));
    expect(state.sessions[0].lines).toHaveLength(1);
    expect(reducer(state, output(4)).sessions[0].lines).toHaveLength(1);
  });

  it("aplica los eventos nuevos en orden", () => {
    const state = reducer(reducer(withSnapshot(5), output(6)), output(7));
    expect(state.seq).toBe(7);
    expect(state.sessions[0].lines.map((l) => l.seq)).toEqual([6, 7]);
  });

  it("conserva como máximo las últimas líneas", () => {
    let state = withSnapshot(0);
    for (let seq = 1; seq <= MAX_LINES + 3; seq++) state = reducer(state, output(seq));
    expect(state.sessions[0].lines).toHaveLength(MAX_LINES);
    expect(state.sessions[0].lines[0].seq).toBe(4);
  });

  it("una sesión nueva va primero y una conocida se actualiza", () => {
    let state = reducer(withSnapshot(1), {
      type: "event",
      seq: 2,
      event: { type: "session_changed", info: info("s2") },
    });
    expect(state.sessions.map((s) => s.info.id)).toEqual(["s2", "s1"]);
    state = reducer(state, {
      type: "event",
      seq: 3,
      event: { type: "session_changed", info: info("s1", false) },
    });
    expect(state.sessions[1].info.state).toEqual({ state: "stopped" });
  });

  it("guarda la elección al cerrar", () => {
    const state = reducer(withSnapshot(1), {
      type: "event",
      seq: 2,
      event: { type: "close_behavior_changed", behavior: "keep_running" },
    });
    expect(state.closeBehavior).toBe("keep_running");
  });
});

describe("resync", () => {
  it("pide otra instantánea, aunque su seq sea 0, y esta lo resuelve", () => {
    const state = reducer(withSnapshot(5), { type: "event", seq: 0, event: { type: "resync" } });
    expect(state.needsSnapshot).toBe(true);
    expect(state.seq).toBe(5);
    const fresh = reducer(state, { type: "snapshot", snapshot: snapshot(9) });
    expect(fresh.needsSnapshot).toBe(false);
    expect(fresh.seq).toBe(9);
  });
});

describe("núcleo perdido", () => {
  it("conserva lo que se veía y muestra el motivo", () => {
    const state = reducer(withSnapshot(5, line(5)), { type: "lost", reason: "se cortó" });
    expect(state.connection).toEqual({ status: "lost", reason: "se cortó" });
    expect(state.sessions[0].lines).toHaveLength(1);
  });

  it("una sesión activa deja de constar como activa", () => {
    const state = reducer(withSnapshot(5), { type: "lost", reason: "se cortó" });
    expect(state.sessions[0].info.state).toEqual({ state: "interrupted" });
    expect(state.sessions[0].info.pid).toBeNull();
    expect(hasActiveSessions(state)).toBe(false);
  });

  it("al reconectar se vuelve a conectado", () => {
    const lost = reducer(initialState, { type: "lost", reason: "x" });
    const state = reducer(reducer(lost, { type: "connecting" }), { type: "connected", corePid: 7 });
    expect(state.connection).toEqual({ status: "connected", corePid: 7 });
  });
});

describe("sesiones activas", () => {
  it("solo cuenta las que están en marcha", () => {
    expect(hasActiveSessions(withSnapshot(1))).toBe(true);
    expect(hasActiveSessions(initialState)).toBe(false);
  });
});
