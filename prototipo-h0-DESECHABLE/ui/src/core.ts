import { Channel, invoke } from "@tauri-apps/api/core";

export type Role = "user" | "agent";
export type Kind = "user" | "prose" | "code" | "activity";

export type FromCore =
  | { t: "msg_start"; id: number; role: Role; kind: Kind }
  | { t: "msg_delta"; id: number; text: string }
  | { t: "msg_end"; id: number }
  | { t: "sim_done" }
  | { t: "pty_data"; data_b64: string }
  | { t: "pty_exit" }
  | { t: "pong" };

export type ToCore =
  | { t: "sim_start"; seed: number; count: number; chars_por_delta: number; hz: number }
  | { t: "sim_stop" }
  | { t: "pty_open"; cols: number; rows: number }
  | { t: "pty_input"; data: string }
  | { t: "pty_resize"; cols: number; rows: number }
  | { t: "ping" };

type Listener = (msg: FromCore) => void;
const listeners = new Set<Listener>();

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

let connected: Promise<void> | null = null;

export function connect(): Promise<void> {
  connected ??= (async () => {
    const channel = new Channel<string>();
    channel.onmessage = (line) => {
      const msg = JSON.parse(line) as FromCore;
      for (const l of listeners) l(msg);
    };
    return invoke<void>("core_connect", { onEvent: channel });
  })();
  return connected;
}

export function send(msg: ToCore): Promise<void> {
  return invoke("core_send", { json: JSON.stringify(msg) });
}
