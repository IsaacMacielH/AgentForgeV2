import { useCallback, useEffect, useReducer, useRef } from "react";
import { connect, replaceCore, send, type ConnectError, type Connected } from "./core";
import type { BridgeEvent } from "./generated/BridgeEvent";
import { initialState, reducer, type SeqEvent } from "./store";

const PAGE = 100;
const BATCH_MS = 16;

export type UseCoreOptions = {
  onCloseRequested?: () => void;
  onTerminalOutput?: (terminal: string, data: string) => void;
  onConnected?: (connected: Connected) => Promise<void> | void;
};

export function useCore(options: UseCoreOptions = {}) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const latestState = useRef(state);
  latestState.current = state;

  const pending = useRef<SeqEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushEvents = useCallback(() => {
    timer.current = null;
    const events = pending.current;
    pending.current = [];
    if (events.length > 0) dispatch({ type: "events", events });
  }, []);

  const refresh = useCallback(async () => {
    const result = await send({ type: "get_snapshot" });
    if (result.type === "snapshot") dispatch({ type: "snapshot", snapshot: result.snapshot });
  }, []);

  const loadThread = useCallback(async (conversation: string, limit = PAGE) => {
    const result = await send({ type: "get_messages", conversation, before: null, limit });
    if (result.type === "messages") {
      dispatch({
        type: "messages",
        conversation,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  }, []);

  const loadOlder = useCallback(async (conversation: string) => {
    const before = latestState.current.threads[conversation]?.messages[0]?.id ?? null;
    const result = await send({ type: "get_messages", conversation, before, limit: PAGE });
    if (result.type === "messages") {
      dispatch({
        type: "older",
        conversation,
        messages: result.messages,
        hasMore: result.has_more,
      });
    }
  }, []);

  const onEvent = useCallback(
    (event: BridgeEvent) => {
      switch (event.type) {
        case "server":
          if (event.message.kind === "event" && event.message.event.type === "terminal_output") {
            optionsRef.current.onTerminalOutput?.(event.message.event.terminal, event.message.event.data);
          } else if (event.message.kind === "event") {
            pending.current.push({ seq: event.message.seq, event: event.message.event });
            timer.current ??= setTimeout(flushEvents, BATCH_MS);
          }
          break;
        case "core_lost":
          flushEvents();
          dispatch({ type: "lost", reason: event.reason });
          break;
        case "close_requested":
          optionsRef.current.onCloseRequested?.();
          break;
      }
    },
    [flushEvents],
  );

  const start = useCallback(async () => {
    dispatch({ type: "connecting" });
    try {
      const connected = await connect(onEvent);
      dispatch({
        type: "connected",
        corePid: connected.core_pid,
        versions: { app: connected.app_version, core: connected.core_version },
      });
      await refresh();
      if (optionsRef.current.onConnected) {
        await optionsRef.current.onConnected(connected);
      }
    } catch (error) {
      const failure = error as Partial<ConnectError> | string;
      if (typeof failure === "object" && failure && typeof failure.message === "string") {
        dispatch({ type: "lost", reason: failure.message, mismatch: failure.mismatch === true });
      } else {
        dispatch({ type: "lost", reason: String(error) });
      }
    }
  }, [onEvent, refresh]);

  const replaceAndStart = useCallback(async () => {
    dispatch({ type: "connecting" });
    try {
      await replaceCore();
    } catch (error) {
      dispatch({ type: "lost", reason: String(error), mismatch: true });
      return;
    }
    await start();
  }, [start]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(() => {
    if (!state.needsSnapshot) return;
    void refresh();
    if (state.selected) void loadThread(state.selected);
  }, [state.needsSnapshot, state.selected, refresh, loadThread]);

  return {
    state,
    dispatch,
    refresh,
    loadThread,
    loadOlder,
    start,
    replaceAndStart,
  };
}
