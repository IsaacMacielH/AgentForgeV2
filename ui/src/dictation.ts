import { invoke } from "@tauri-apps/api/core";

export type DictationState =
  | "idle"
  | "starting"
  | "listening"
  | "stopping"
  | "transcribing"
  | "complete"
  | "cancelled"
  | "error";

export type DictationStatus = { state: DictationState; error?: string };

export function isActive(state: DictationState): boolean {
  return (
    state === "starting" ||
    state === "listening" ||
    state === "stopping" ||
    state === "transcribing"
  );
}

export function dictationLabel(state: DictationState): string {
  switch (state) {
    case "listening":
      return "Escuchando";
    case "stopping":
      return "Deteniendo";
    case "transcribing":
      return "Transcribiendo";
    default:
      return "Dictar";
  }
}

/** Junta el borrador y lo dictado: con espacio en medio, sin duplicar el espacio. */
export function mergeDictation(draft: string, text: string): string {
  if (!text) {
    return draft;
  }
  if (!draft) {
    return text;
  }
  if (draft.endsWith(" ") && text.startsWith(" ")) {
    return `${draft}${text.trimStart()}`;
  }
  if (draft.endsWith(" ") || text.startsWith(" ")) {
    return `${draft}${text}`;
  }
  return `${draft} ${text}`;
}

export async function dictationStatus(): Promise<DictationStatus> {
  return invoke<DictationStatus>("dictation_status");
}

export async function dictationStart(): Promise<void> {
  await invoke("dictation_start");
}

export async function dictationStop(): Promise<string> {
  return invoke<string>("dictation_stop");
}

export async function dictationCancel(): Promise<void> {
  await invoke("dictation_cancel");
}
