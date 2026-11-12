// Registro de atajos (interactions.md, «Atajos de teclado»): los de la referencia que tienen equivalente en
// AgentForge, y Ctrl+Mayús+J, que es propio (Ctrl+J abre la terminal, como en la referencia: plan.md, 5). De aquí salen las teclas que se atienden, el atajo de cada tooltip y
// menú, y la lista de Ajustes → Atajos. Cada acción la registra quien la sabe hacer (`useShortcut`); un solo
// oyente de la ventana busca el atajo y llama al último que se registró y la acepta.
import { useEffect, useRef } from "react";

export type ShortcutGroup = "Navegación" | "Conversación" | "Distribución";

/** Una combinación. `key` es `KeyboardEvent.key`; `code`, la tecla física cuando el carácter cambia con el teclado. */
export interface Chord {
  key: string;
  code?: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** Cómo se escribe la tecla, si no es `key`. */
  label?: string;
}

export interface Shortcut {
  id: string;
  label: string;
  group: ShortcutGroup;
  chords: Chord[];
  /** También con el foco en una terminal, que si no recibe sus teclas (Ctrl+L, Ctrl+P, Ctrl+N…). */
  inTerminal?: boolean;
  /** También con un diálogo o un menú abierto. */
  inModal?: boolean;
}

const ctrl = (key: string, extra: Partial<Chord> = {}): Chord => ({ key, ctrl: true, ...extra });

export const SHORTCUTS = [
  { id: "search", label: "Buscar conversaciones", group: "Navegación", chords: [ctrl("k")], inTerminal: true },
  { id: "search-files", label: "Buscar archivos", group: "Navegación", chords: [ctrl("p")] },
  { id: "commands", label: "Selector de comandos", group: "Navegación", chords: [ctrl("p", { shift: true })] },
  {
    id: "new-conversation",
    label: "Conversación nueva",
    group: "Navegación",
    chords: [ctrl("n"), ctrl("o", { shift: true }), ctrl("l", { shift: true })],
  },
  {
    id: "back",
    label: "Atrás",
    group: "Navegación",
    chords: [{ key: "ArrowLeft", alt: true, label: "←" }, ctrl("[")],
  },
  {
    id: "forward",
    label: "Adelante",
    group: "Navegación",
    chords: [{ key: "ArrowRight", alt: true, label: "→" }, ctrl("]")],
  },
  { id: "previous-conversation", label: "Conversación anterior", group: "Navegación", chords: [{ key: "ArrowUp", alt: true, label: "↑" }] },
  { id: "next-conversation", label: "Conversación siguiente", group: "Navegación", chords: [{ key: "ArrowDown", alt: true, label: "↓" }] },
  {
    id: "next-attention",
    label: "Ir a lo siguiente que te necesita",
    group: "Navegación",
    chords: [ctrl("j", { shift: true })],
    inTerminal: true,
  },
  { id: "settings", label: "Ajustes", group: "Navegación", chords: [ctrl(",")], inTerminal: true },
  { id: "shortcuts", label: "Atajos de teclado", group: "Navegación", chords: [ctrl("?")], inTerminal: true },

  { id: "focus-composer", label: "Escribir en la conversación", group: "Conversación", chords: [ctrl("l"), ctrl("i")] },
  { id: "model-picker", label: "Elegir agente y modelo", group: "Conversación", chords: [ctrl("/")] },
  { id: "project-picker", label: "Elegir proyecto", group: "Conversación", chords: [ctrl(";")] },
  { id: "environment-picker", label: "Elegir entorno", group: "Conversación", chords: [ctrl(".")] },
  { id: "archive", label: "Archivar la conversación", group: "Conversación", chords: [ctrl("a", { alt: true })] },
  { id: "pin", label: "Fijar la conversación", group: "Conversación", chords: [{ key: "p", alt: true, shift: true }] },

  { id: "toggle-sidebar", label: "Mostrar u ocultar la barra lateral", group: "Distribución", chords: [ctrl("b")], inTerminal: true },
  // Dentro de una terminal, Ctrl+J es suyo (salto de línea).
  { id: "terminal", label: "Abrir una terminal", group: "Distribución", chords: [ctrl("j"), ctrl("`", { code: "Backquote" })] },
] as const satisfies readonly Shortcut[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

export const GROUPS: ShortcutGroup[] = ["Navegación", "Conversación", "Distribución"];

/** La entrada del registro. */
export function shortcut(id: ShortcutId): Shortcut {
  return SHORTCUTS.find((entry) => entry.id === id) as Shortcut;
}

/** Un símbolo (no una letra, un número ni una tecla con nombre): en otros teclados puede pedir Mayús o AltGr. */
const isSymbol = (key: string) => key.length === 1 && !/[a-z0-9]/i.test(key);

/** Cómo se lee una combinación: «Ctrl + Mayús + P». */
export function chordLabel(chord: Chord, backquote = backquoteKey): string {
  const key = chord.code === "Backquote" ? backquote : (chord.label ?? (chord.key.length === 1 ? chord.key.toUpperCase() : chord.key));
  return [chord.ctrl && "Ctrl", chord.alt && "Alt", chord.shift && "Mayús", key].filter(Boolean).join(" + ");
}

/** El atajo principal de una acción, para su tooltip o su menú. */
export function shortcutLabel(id: ShortcutId): string {
  return chordLabel(shortcut(id).chords[0]);
}

type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/**
 * Si la tecla pulsada es esta combinación. Ctrl, Alt y Mayús deben coincidir, con dos holguras para los
 * símbolos: Mayús no cuenta (en un teclado español «/» y «?» la piden) y, con Ctrl, Alt tampoco (AltGr es
 * Ctrl + Alt, y «[» la pide).
 */
export function matches(chord: Chord, event: KeyEventLike): boolean {
  if (event.metaKey) return false;
  const symbol = isSymbol(chord.key) && !chord.code;
  if (chord.code ? event.code !== chord.code : event.key.toLowerCase() !== chord.key.toLowerCase()) return false;
  if (event.ctrlKey !== (chord.ctrl ?? false)) return false;
  if (!(symbol && chord.ctrl) && event.altKey !== (chord.alt ?? false)) return false;
  if (!symbol && event.shiftKey !== (chord.shift ?? false)) return false;
  return true;
}

/** Las acciones que pide una tecla. */
export function shortcutsFor(event: KeyEventLike): Shortcut[] {
  return (SHORTCUTS as readonly Shortcut[]).filter((entry) => entry.chords.some((chord) => matches(chord, event)));
}

// ---------- En la ventana ----------

/** `run` devuelve `false` si no la atiende (su panel no tiene el foco, no hay conversación): se prueba la anterior. */
type Registered = { run: () => boolean | void; modal: boolean };
const handlers = new Map<string, Registered[]>();

/** El carácter de la tecla física de «`» en el teclado de quien usa la ventana (en español, «º»). */
let backquoteKey = "`";

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  const target = event.target instanceof Element ? event.target : null;
  const inTerminal = target?.closest(".xterm") != null;
  // Con un diálogo, un menú o el buscador abiertos, solo lo que se registró para ellos.
  const modal = document.querySelector('[aria-modal="true"], [role="menu"]') != null;
  for (const entry of shortcutsFor(event)) {
    if (inTerminal && !entry.inTerminal) continue;
    const stack = handlers.get(entry.id) ?? [];
    for (let index = stack.length - 1; index >= 0; index--) {
      const handler = stack[index];
      if (modal && !entry.inModal && !handler.modal) continue;
      if (handler.run() === false) continue;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
}

/** Empieza a atender los atajos. Una vez, al arrancar. */
export function startShortcuts(): void {
  window.addEventListener("keydown", onKey, { capture: true });
  const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
  keyboard
    ?.getLayoutMap()
    .then((layout) => {
      backquoteKey = layout.get("Backquote") ?? backquoteKey;
    })
    .catch(() => {});
}

/**
 * Registra lo que hace un atajo mientras el componente está montado. Con `modal`, también con un diálogo, un
 * menú o el buscador abiertos (para el propio buscador).
 */
export function useShortcut(id: ShortcutId, run: () => boolean | void, { enabled = true, modal = false } = {}) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!enabled) return;
    const entry: Registered = { run: () => latest.current(), modal };
    const stack = handlers.get(id) ?? [];
    stack.push(entry);
    handlers.set(id, stack);
    return () => {
      const list = handlers.get(id) ?? [];
      list.splice(list.indexOf(entry), 1);
    };
  }, [id, enabled, modal]);
}

/**
 * Si un control puede atender un atajo: está en la página, a la vista, habilitado y, con el chat dividido, en
 * el panel que tiene el foco.
 */
export function canAct(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected || element.getClientRects().length === 0) return false;
  if ((element as HTMLButtonElement).disabled) return false;
  return element.closest('[data-focused="false"]') === null;
}
