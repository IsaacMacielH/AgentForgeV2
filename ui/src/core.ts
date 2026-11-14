// La vía hacia el núcleo, a través de la ventana.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { Attachment } from "./attachments";
import type { BridgeEvent } from "./generated/BridgeEvent";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";

/** Lo que devuelve la ventana al conectar con el núcleo. */
export type Connected = { core_pid: number; core_version: string; app_version: string };

/** Por qué no conectó. `mismatch`: el núcleo en marcha habla otra versión del protocolo. */
export type ConnectError = { message: string; mismatch: boolean };

export function connect(onEvent: (event: BridgeEvent) => void): Promise<Connected> {
  const channel = new Channel<BridgeEvent>();
  channel.onmessage = onEvent;
  return invoke<Connected>("core_connect", { channel });
}

/** Apaga un núcleo de otra versión, para que la ventana arranque el suyo. */
export function replaceCore(): Promise<void> {
  return invoke("core_replace");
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

/** Dónde va una pestaña del navegador, en píxeles lógicos. */
export type Bounds = { x: number; y: number; w: number; h: number };

/** Abre una pestaña del navegador, o navega si ya existe. */
export function browserOpen(tab: string, url: string, bounds: Bounds): Promise<void> {
  return invoke("browser_open", { tab, url, bounds });
}

/** Coloca una pestaña y la muestra, o la oculta. */
export function browserPlace(tab: string, bounds: Bounds, visible: boolean): Promise<void> {
  return invoke("browser_place", { tab, bounds, visible });
}

export function browserNavigate(tab: string, url: string): Promise<void> {
  return invoke("browser_navigate", { tab, url });
}

/** Atrás con -1, adelante con 1, recargar con 0. */
export function browserHistory(tab: string, step: -1 | 0 | 1): Promise<void> {
  return invoke("browser_history", { tab, step });
}

/** La memoria privada del navegador, en MB. `null` sin pestañas. */
export function browserMemory(): Promise<number | null> {
  return invoke<number | null>("browser_memory");
}

/** El zoom de una pestaña: 1 es el 100 %. El núcleo lo acota entre 0.5 y 2. */
export function browserZoom(tab: string, factor: number): Promise<void> {
  return invoke("browser_zoom", { tab, factor });
}

/** Recarga la pestaña sin usar la caché. */
export function browserHardReload(tab: string): Promise<void> {
  return invoke("browser_hard_reload", { tab });
}

/** Borra las cookies o la caché de todo el navegador de AgentForge, no solo de esa pestaña. */
export function browserClear(tab: string, what: "cookies" | "cache"): Promise<void> {
  return invoke("browser_clear", { tab, what });
}

/** El tamaño con el que se dibuja la página. `null` vuelve al del panel. */
export function browserEmulate(
  tab: string,
  size: { width: number; height: number; mobile: boolean } | null,
): Promise<void> {
  return invoke("browser_emulate", {
    tab,
    width: size?.width ?? null,
    height: size?.height ?? null,
    mobile: size?.mobile ?? false,
  });
}

/** Fuerza el tema que ve la página. `null` vuelve al del sistema. */
export function browserColorScheme(tab: string, scheme: "light" | "dark" | null): Promise<void> {
  return invoke("browser_color_scheme", { tab, scheme });
}

export function browserClose(tab: string): Promise<void> {
  return invoke("browser_close", { tab });
}

/** El selector de carpetas del sistema. `null` si se cancela. */
export function pickFolder(added = false): Promise<string | null> {
  return invoke<string | null>("pick_folder", { added });
}

/** Pregunta dónde guardar `text` con el nombre propuesto `name`. La ruta, o `null` si se cancela. */
export function saveTextFile(name: string, text: string): Promise<string | null> {
  return invoke<string | null>("save_text_file", { name, text });
}

/** Archivos elegidos en el diálogo para adjuntar. */
export function pickFiles(): Promise<string[]> {
  return invoke<string[]>("pick_files");
}

/** El tipo de un archivo; si no se puede adjuntar, la promesa falla con el motivo. */
export function inspectAttachment(path: string): Promise<Attachment> {
  return invoke<Attachment>("attachment_inspect", { path });
}

/** Guarda una imagen pegada y la describe como un adjunto más; si no vale, la promesa falla con el motivo. */
export function pasteAttachment(bytes: Uint8Array): Promise<Attachment> {
  return invoke<Attachment>("attachment_paste", bytes);
}

/** Los bytes de una imagen adjunta, para verla. */
export function attachmentImage(path: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("attachment_image", { path });
}
