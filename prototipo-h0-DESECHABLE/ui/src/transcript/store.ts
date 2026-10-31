import type { FromCore, Kind, Role } from "../core";

export type Msg = { id: number; role: Role; kind: Kind; text: string; done: boolean };

type Schedule = (cb: () => void) => void;

/** Acumula las partes fuera de React y publica como mucho una vez por frame. */
export class TranscriptStore {
  msgs: Msg[] = [];
  version = 0;
  streaming = false;
  private byId = new Map<number, Msg>();
  private scheduled = false;
  private listeners = new Set<() => void>();
  onDone: (() => void) | null = null;

  constructor(private schedule: Schedule = (cb) => void requestAnimationFrame(cb)) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  getVersion = () => this.version;

  ingest = (m: FromCore) => {
    switch (m.t) {
      case "msg_start": {
        const msg: Msg = { id: m.id, role: m.role, kind: m.kind, text: "", done: false };
        this.msgs = [...this.msgs, msg];
        this.byId.set(m.id, msg);
        this.streaming = true;
        break;
      }
      case "msg_delta": {
        const msg = this.byId.get(m.id);
        if (msg) msg.text += m.text;
        break;
      }
      case "msg_end": {
        const msg = this.byId.get(m.id);
        if (msg) msg.done = true;
        break;
      }
      case "sim_done":
        this.streaming = false;
        this.onDone?.();
        break;
      default:
        return;
    }
    this.requestPublish();
  };

  /** Mensaje escrito en el compositor. */
  addLocal(text: string) {
    const id = -1 - this.msgs.length;
    const msg: Msg = { id, role: "user", kind: "user", text, done: true };
    this.msgs = [...this.msgs, msg];
    this.byId.set(id, msg);
    this.requestPublish();
  }

  stop() {
    this.streaming = false;
    for (const m of this.msgs) m.done = true;
    this.requestPublish();
  }

  reset() {
    this.msgs = [];
    this.byId.clear();
    this.streaming = false;
    this.requestPublish();
  }

  private requestPublish() {
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.version += 1;
      for (const l of this.listeners) l();
    });
  }
}

export const transcript = new TranscriptStore();
