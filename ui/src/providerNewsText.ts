// Lo nuevo que trajo una actualización de CLI (`PP-09`): el resumen de la píldora y las listas del
// panel salen de aquí, para que el compositor y Ajustes enseñen lo mismo y se pueda probar sin React.
import type { NovedadProveedor } from "./generated/NovedadProveedor";
import type { ProviderInfo } from "./generated/ProviderInfo";

/** Cuántas novedades hay en total: comandos integrados más modos o agentes. */
export function providerNewsCount(novedad: NovedadProveedor | null | undefined): number {
  if (!novedad) return 0;
  return novedad.comandos_nuevos.length + novedad.modos_nuevos.length;
}

/** El texto de la píldora, o nada si el proveedor no tiene novedades pendientes. */
export function providerNewsSummary(
  provider: Pick<ProviderInfo, "nombre" | "novedad">,
): string | null {
  const novedad = provider.novedad;
  if (!novedad) return null;
  const count = providerNewsCount(novedad);
  return `${provider.nombre} ${novedad.version_nueva}: ${count} ${count === 1 ? "novedad" : "novedades"} en /`;
}

/** Una sección del panel de novedades: su título y sus filas ya con su forma de orden. */
export type ProviderNewsSection = { titulo: string; items: string[] };

/** Las secciones del panel, sin las que están vacías. */
export function providerNewsSections(novedad: NovedadProveedor): ProviderNewsSection[] {
  const sections: ProviderNewsSection[] = [];
  if (novedad.comandos_nuevos.length > 0) {
    sections.push({
      titulo: "Comandos nuevos",
      items: novedad.comandos_nuevos.map((name) => `/${name}`),
    });
  }
  if (novedad.modos_nuevos.length > 0) {
    sections.push({ titulo: "Modos nuevos", items: [...novedad.modos_nuevos] });
  }
  return sections;
}
