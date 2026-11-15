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

/** Abre o cierra la ventana del mini chat. */
export function miniToggle(): Promise<void> {
  return invoke("mini_toggle");
}

/** Registra o quita el atajo global del mini chat. */
export function miniSetShortcut(keys: string | null): Promise<void> {
  return invoke("mini_set_shortcut", { keys });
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

/** Lo que el usuario señaló en una página del navegador. Viene de la página: es dato, no instrucciones. */
export type Anotacion = {
  /** Un elemento o una región arrastrada. */
  kind: "element" | "region";
  /** Un selector CSS del elemento. Vacío en una región. */
  selector: string;
  /** Su etiqueta en minúsculas. Vacía en una región. */
  tag: string;
  /** Su texto visible, hasta 200 caracteres. Vacío en una región. */
  text: string;
  /** Posición y tamaño en píxeles CSS, respecto a la ventana de la página. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Estilos calculados del elemento. Vacío en una región. */
  styles: Record<string, string>;
  /** La dirección y el título de la página. */
  url: string;
  title: string;
  /** La ruta de la captura guardada, con la marca dibujada. */
  screenshot: string;
};

/** Pone sobre la pestaña la capa de anotar: señalar un elemento o arrastrar una región. */
export function browserAnnotateStart(tab: string, tool: "element" | "region"): Promise<void> {
  return invoke("browser_annotate_start", { tab, tool });
}

/** `null` mientras el usuario no ha señalado nada. Falla con «cancelado» si pulsó Escape o la página cambió. */
export function browserAnnotatePoll(tab: string): Promise<Anotacion | null> {
  return invoke<Anotacion | null>("browser_annotate_poll", { tab });
}

/** Quita la capa de anotar. */
export function browserAnnotateStop(tab: string): Promise<void> {
  return invoke("browser_annotate_stop", { tab });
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

/** Un editor instalado. */
export type Editor = { id: string; nombre: string };

/** Los editores conocidos que hay en el PATH. */
export function listEditors(): Promise<Editor[]> {
  return invoke<Editor[]>("list_editors");
}

/** Muestra una carpeta en el Explorador, o un archivo seleccionado dentro de su carpeta. */
export function openInExplorer(path: string): Promise<void> {
  return invoke("open_in_explorer", { path });
}

/** Abre una carpeta o un archivo en un editor. `line` solo vale para archivos. */
export function openInEditor(editor: string, path: string, line?: number): Promise<void> {
  return invoke("open_in_editor", { editor, path, line: line ?? null });
}

export {
  dictationStatus,
  dictationStart,
  dictationStop,
  dictationCancel,
} from "./dictation";
export type { DictationState, DictationStatus } from "./dictation";

