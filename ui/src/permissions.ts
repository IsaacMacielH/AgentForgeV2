// Los textos de los permisos. Lo que decide de verdad está en el núcleo.
import type { Concesion } from "./generated/Concesion";
import type { ModoPermisos } from "./generated/ModoPermisos";

export const MODES: { value: ModoPermisos; label: string; description: string }[] = [
  {
    value: "solo_lectura",
    label: "Solo lectura",
    description: "Planifica y lee. No escribe ni ejecuta.",
  },
  {
    value: "preguntar",
    label: "Preguntar",
    description: "Pregunta antes de escribir o de ejecutar un comando que no sea trivial.",
  },
  {
    value: "aceptar_ediciones",
    label: "Aceptar ediciones",
    description: "Edita en sus carpetas sin preguntar. Pregunta fuera de ellas y antes de ejecutar comandos.",
  },
  {
    value: "automatico",
    label: "Automático",
    description: "Decide el clasificador de la CLI, sin tarjetas. Tus reglas de rechazo siguen valiendo.",
  },
  {
    value: "acceso_total",
    label: "Acceso total",
    description:
      "Sin preguntas y sin barreras de la CLI. Pide confirmación en cada conversación. Tus reglas de rechazo llegan a las CLIs que las admiten.",
  },
];

export function modeLabel(mode: ModoPermisos): string {
  return MODES.find((m) => m.value === mode)?.label ?? mode;
}

export function grantSubject(grant: Concesion): string {
  switch (grant.sujeto.tipo) {
    case "herramienta":
    case "comando":
      return grant.sujeto.patron;
    case "ruta":
      return `${grant.sujeto.acceso === "lectura" ? "leer" : "escribir"} en ${grant.sujeto.ruta}`;
  }
}

export function grantScope(grant: Concesion): string {
  switch (grant.alcance) {
    case "siempre":
      return "Siempre";
    case "conversacion":
      return "Esta conversación";
    case "una_vez":
      return "Una vez";
  }
}
