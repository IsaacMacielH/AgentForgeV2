// Los tamaños con los que el navegador puede dibujar la página: el del panel, un preajuste o una medida libre.

export type Device = { id: string; label: string; width: number; height: number; mobile: boolean };

export const DEVICES: readonly Device[] = [
  { id: "movil", label: "Móvil", width: 390, height: 844, mobile: true },
  { id: "tableta", label: "Tableta", width: 820, height: 1180, mobile: true },
  { id: "portatil", label: "Portátil", width: 1366, height: 768, mobile: false },
];

/** Lo que eligió el usuario: el tamaño del panel, un preajuste o una medida libre. */
export type DeviceChoice =
  | { kind: "panel" }
  | { kind: "preset"; id: string }
  | { kind: "custom"; width: number; height: number };

/** El tamaño que hay que pedir a la ventana; `null` para el del panel. */
export function sizeOf(choice: DeviceChoice): { width: number; height: number; mobile: boolean } | null {
  switch (choice.kind) {
    case "panel":
      return null;
    case "preset": {
      const device = DEVICES.find((d) => d.id === choice.id);
      return device ? { width: device.width, height: device.height, mobile: device.mobile } : null;
    }
    case "custom":
      return { width: choice.width, height: choice.height, mobile: false };
  }
}

/** Un número de píxeles escrito por el usuario: entero entre 200 y 4000, o `null`. */
export function parsePixels(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 200 && value <= 4000 ? value : null;
}
