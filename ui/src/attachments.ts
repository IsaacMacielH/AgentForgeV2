// Los adjuntos del mensaje que se está escribiendo. El núcleo los vuelve a comprobar al enviar.
import type { TipoAdjunto } from "./generated/TipoAdjunto";

/** Un archivo listo para adjuntar, como lo describe la ventana. */
export type Attachment = { ruta: string; nombre: string; tipo: TipoAdjunto };

export const MAX_ATTACHMENTS = 8;

/** Añade sin repetir rutas y sin pasar del máximo. Si alguno no cabe, lo dice. */
export function addAttachments(
  current: Attachment[],
  incoming: Attachment[],
): { list: Attachment[]; error: string | null } {
  const list = [...current];
  let error: string | null = null;
  for (const attachment of incoming) {
    if (list.some((existing) => existing.ruta === attachment.ruta)) continue;
    if (list.length >= MAX_ATTACHMENTS) {
      error = `Puedes adjuntar como máximo ${MAX_ATTACHMENTS} archivos.`;
      break;
    }
    list.push(attachment);
  }
  return { list, error };
}

export function removeAttachment(list: Attachment[], ruta: string): Attachment[] {
  return list.filter((attachment) => attachment.ruta !== ruta);
}

/**
 * Las imágenes de lo pegado, como la de una captura con Windows + Mayús + S. Si también trae texto (al
 * copiar celdas de Excel o de Word llega además su dibujo), se pega el texto y no se adjunta nada.
 */
export function pastedImages(data: { types: readonly string[]; files: ArrayLike<File> }): File[] {
  if (data.types.includes("text/plain")) return [];
  return Array.from(data.files).filter((file) => file.type.startsWith("image/"));
}

/** Si un punto en píxeles CSS cae dentro de un rectángulo. */
export function inside(rect: Pick<DOMRect, "left" | "top" | "right" | "bottom">, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}
