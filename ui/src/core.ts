// La vía hacia el núcleo, a través de la ventana.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { BridgeEvent } from "./generated/BridgeEvent";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";

export function connect(onEvent: (event: BridgeEvent) => void): Promise<number> {
  const channel = new Channel<BridgeEvent>();
  channel.onmessage = onEvent;
  return invoke<number>("core_connect", { channel });
}

export function send(command: Command): Promise<CommandResult> {
  return invoke<CommandResult>("core_send", { command });
}

/** Pone la ventana delante. */
export async function focusWindow(): Promise<void> {
  await invoke("window_focus");
}

/** La conversación que pidió un enlace al abrir esta ventana. */
export async function initialLink(): Promise<string | null> {
  return invoke<string | null>("initial_link");
}

export function closeWindow(): Promise<void> {
  return invoke("window_close");
}

/** El selector de carpetas del sistema. `null` si se cancela. */
export function pickFolder(added = false): Promise<string | null> {
  return invoke<string | null>("pick_folder", { added });
}
