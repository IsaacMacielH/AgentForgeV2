// Datos de ejemplo de las capturas de docs/design.
export const CONVERSATION_TITLE = "Prueba de memoria de H0";

export const PERMISSION_COMMAND = "powershell -File medir-ram.ps1 -Proceso agentforge -Segundos 60";

export const PERMISSION_MODES = [
  { id: "read", name: "Solo lectura", desc: "Analiza y propone. No cambia nada" },
  { id: "ask", name: "Preguntar", desc: "Pide permiso antes de editar o ejecutar" },
  { id: "edits", name: "Aceptar ediciones", desc: "Edita solo. Pregunta antes de ejecutar" },
  { id: "auto", name: "Automático", desc: "Decide el clasificador de la CLI, sin avisarte" },
  { id: "full", name: "Acceso total", desc: "Sin preguntas. Pide confirmar en cada conversación", danger: true },
] as const;

export const PRESETS = [
  { name: "Diario", letter: "C", color: "#D9775F", detail: "Opus 5.5 · Alto" },
  { name: "Rápido", letter: "A", color: "#8AA0F0", detail: "Gemini 3.8 Flash · Alto" },
];

export const PROVIDERS = [
  { name: "Claude", letter: "C", color: "#D9775F", state: "Disponible" },
  { name: "Codex", letter: "O", color: "#ECEDEE", state: "Disponible" },
  { name: "OpenCode", letter: "C", color: "#B4B8BD", state: "Sin sesión" },
  { name: "Antigravity", letter: "A", color: "#8AA0F0", state: "Sin preguntas", attention: true },
];
