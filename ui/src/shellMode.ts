import type { TerminalInfo } from "./generated/TerminalInfo";

/** El comando de un mensaje en modo shell: lo que sigue al `!` inicial, recortado. `null` si el texto no empieza por `!`, si tras él no hay nada, o si tiene más de una línea. */
export function shellCommand(text: string): string | null {
  if (!text.startsWith("!")) return null;
  if (text.includes("\n") || text.includes("\r")) return null;
  const command = text.slice(1).trim();
  return command.length > 0 ? command : null;
}

/** El texto está en modo shell (empieza por `!`), aunque el comando aún esté vacío. */
export function inShellMode(text: string): boolean {
  return text.startsWith("!") && !text.includes("\n") && !text.includes("\r");
}

/** La terminal donde ejecutar: la última terminal normal en marcha de ese proyecto que no sea de una acción ni una TUI. */
export function shellTerminal(
  terminals: readonly TerminalInfo[],
  espacio: string,
): TerminalInfo | undefined {
  for (let i = terminals.length - 1; i >= 0; i--) {
    const t = terminals[i];
    if (
      t.espacio === espacio &&
      t.state.estado === "running" &&
      t.kind.tipo === "shell" &&
      (t.accion === null || t.accion === undefined)
    ) {
      return t;
    }
  }
  return undefined;
}
