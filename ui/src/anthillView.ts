// La vista del narrador en la interfaz (AH-20): cuánto hace que se publicó, si va atrasada y las
// etiquetas de sus enumeraciones. Lógica pura, sin React: la pinta la pestaña Resumen del panel de
// Anthill (AnthillResumen.tsx).
//
// Se llama `anthillView.ts` y no `anthillResumen.ts`, como pedía la ficha: en Windows ese nombre y
// `AnthillResumen.tsx` solo se diferencian por la `A`, y la resolución de módulos no los distingue.
// Lo mismo pasó en AH-11 (AnthillTablero frente a anthillBoard).
import type { EstadoTramo } from "./generated/EstadoTramo";
import type { Gravedad } from "./generated/Gravedad";
import type { HiloVista } from "./generated/HiloVista";
import type { TipoAtencion } from "./generated/TipoAtencion";
import type { TramoVista } from "./generated/TramoVista";
import type { Vista } from "./generated/Vista";

/** Cuántos mensajes de ventaja hacen «desactualizado» el resumen. */
export const STALE_GAP = 10;

/** Hace cuánto, en palabras: «hace 30 s», «hace 5 min», «hace 2 h». */
export function agoLabel(ms: number, ahoraMs: number): string {
  const secs = Math.max(0, Math.round((ahoraMs - ms) / 1000));
  if (secs < 60) return `hace ${secs} s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `hace ${mins} min`;
  const horas = Math.floor(mins / 60);
  if (horas < 24) return `hace ${horas} h`;
  return `hace ${Math.floor(horas / 24)} d`;
}

/** La línea de estado de la vista: «Leyó hasta el #12 · hace 3 min». */
export function statusLine(vista: Vista, ahoraMs: number): string {
  return `Leyó hasta el #${vista.hasta_seq} · ${agoLabel(vista.actualizado_ms, ahoraMs)}`;
}

/** Si el resumen va atrasado: la cabeza le saca STALE_GAP mensajes. */
export function isStale(vista: Vista, cabeza: number): boolean {
  return cabeza - vista.hasta_seq >= STALE_GAP;
}

/** Los tramos de un hilo, por su id, en el orden del hilo. El id que no está, no se pinta. */
export function tramosOf(vista: Vista, hilo: HiloVista): TramoVista[] {
  return hilo.tramos.flatMap((id) => {
    const tramo = vista.tramos.find((candidato) => candidato.id === id);
    return tramo !== undefined ? [tramo] : [];
  });
}

/** La etiqueta de un estado: En cola, Activo, Bloqueado, Revisión, Hecho, Fallido. */
export function estadoLabel(estado: EstadoTramo): string {
  switch (estado) {
    case "en_cola":
      return "En cola";
    case "activo":
      return "Activo";
    case "bloqueado":
      return "Bloqueado";
    case "revision":
      return "Revisión";
    case "hecho":
      return "Hecho";
    case "fallido":
      return "Fallido";
  }
}

/** La etiqueta de un tipo de atención: Decisión, Fallo, Revisión, Atasco, Cuota, Error, Aviso. */
export function tipoLabel(tipo: TipoAtencion): string {
  switch (tipo) {
    case "decision":
      return "Decisión";
    case "fallo":
      return "Fallo";
    case "revision":
      return "Revisión";
    case "atasco":
      return "Atasco";
    case "cuota":
      return "Cuota";
    case "error":
      return "Error";
    case "aviso":
      return "Aviso";
  }
}

/** La etiqueta de una gravedad: Alta, Media, Baja. */
export function gravedadLabel(gravedad: Gravedad): string {
  switch (gravedad) {
    case "alta":
      return "Alta";
    case "media":
      return "Media";
    case "baja":
      return "Baja";
  }
}
