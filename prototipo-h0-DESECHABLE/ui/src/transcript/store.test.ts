import { describe, expect, it, vi } from "vitest";
import { TranscriptStore } from "./store";

function storeManual() {
  const pending: (() => void)[] = [];
  const store = new TranscriptStore((cb) => pending.push(cb));
  return { store, flush: () => pending.splice(0).forEach((cb) => cb()) };
}

describe("TranscriptStore", () => {
  it("agrupa los deltas y publica una sola vez por frame", () => {
    const { store, flush } = storeManual();
    const listener = vi.fn();
    store.subscribe(listener);
    store.ingest({ t: "msg_start", id: 0, role: "agent", kind: "prose" });
    for (const text of ["a", "b", "c"]) store.ingest({ t: "msg_delta", id: 0, text });
    expect(listener).not.toHaveBeenCalled();
    flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.msgs[0].text).toBe("abc");
  });

  it("sim_done termina el streaming y avisa", () => {
    const { store } = storeManual();
    const onDone = vi.fn();
    store.onDone = onDone;
    store.ingest({ t: "msg_start", id: 0, role: "agent", kind: "prose" });
    expect(store.streaming).toBe(true);
    store.ingest({ t: "sim_done" });
    expect(store.streaming).toBe(false);
    expect(onDone).toHaveBeenCalledOnce();
  });
});
