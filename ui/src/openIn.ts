import type { Editor } from "./core";
import { openInEditor, openInExplorer } from "./core";
import type { MenuItem } from "./ui/Menu";
import type { ToastInput } from "./ui/toasts";

/**
 * Une la ruta de una carpeta de la conversación con una ruta relativa usando `\` y sin duplicar separadores.
 */
export function joinRoot(root: string, relative: string): string {
  const normRoot = root.replace(/\//g, "\\").replace(/\\+$/, "");
  const normRel = relative.replace(/\//g, "\\").replace(/^\\+/, "");
  if (!normRoot) return normRel;
  if (!normRel) return normRoot;
  return `${normRoot}\\${normRel}`;
}

/**
 * Genera las opciones del menú «Abrir en…»: «Explorador de archivos» y una por editor instalado.
 */
export function openInMenuItems(
  targetPath: string,
  editors: Editor[],
  toast: (toast: ToastInput) => void,
  line?: number,
): MenuItem[] {
  return [
    {
      kind: "action",
      label: "Explorador de archivos",
      testId: "open-in-explorer",
      onAction: () => {
        void openInExplorer(targetPath).catch((err) => {
          toast({ tone: "error", title: String(err) });
        });
      },
    },
    ...editors.map((editor) => ({
      kind: "action" as const,
      label: editor.nombre,
      testId: `open-in-${editor.id}`,
      onAction: () => {
        void openInEditor(editor.id, targetPath, line).catch((err) => {
          toast({ tone: "error", title: String(err) });
        });
      },
    })),
  ];
}
