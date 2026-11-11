import type { Project } from "./projects";

/**
 * Dónde empieza la conversación nueva: uno de los proyectos conocidos o cualquier otra carpeta.
 *
 * El agente y el modelo se eligen ya dentro del chat, antes del primer mensaje; dónde se ejecuta cada
 * CLI (Windows o WSL) se decide en Ajustes.
 */
export function NewConversation({
  projects,
  connecting,
  disabled,
  onProject,
  onFolder,
  onCancel,
}: {
  projects: Project[];
  connecting: boolean;
  disabled: boolean;
  onProject: (project: Project) => void;
  onFolder: () => void;
  /** Sin conversación a la que volver, no hay «Volver». */
  onCancel?: () => void;
}) {
  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto p-8" data-testid="empty">
      <div className="w-full max-w-lg">
        <h2 className="text-center text-3xl font-medium tracking-[-0.36px]">
          {connecting ? "Conectando con el núcleo…" : "¿En qué proyecto trabajamos?"}
        </h2>
        {!connecting && projects.length > 0 && (
          <ul aria-label="Proyectos" className="mt-6 max-h-[40vh] space-y-1 overflow-y-auto">
            {projects.map((project) => (
              <li key={project.espacio.id}>
                <button
                  type="button"
                  data-testid="project-choice"
                  data-project={project.espacio.id}
                  disabled={disabled}
                  onClick={() => onProject(project)}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-secondary disabled:opacity-50"
                >
                  <span className="truncate text-base font-medium">{project.espacio.nombre}</span>
                  <span className="truncate text-sm text-muted-foreground">{project.carpeta}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!connecting && (
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              data-testid="open-folder"
              disabled={disabled}
              onClick={onFolder}
              className="rounded-lg border border-card-border px-3 py-2 text-base font-medium hover:bg-secondary disabled:opacity-50"
            >
              {projects.length > 0 ? "Elegir otra carpeta…" : "Abrir una carpeta"}
            </button>
            {onCancel && (
              <button
                type="button"
                data-testid="new-cancel"
                onClick={onCancel}
                className="rounded-lg px-3 py-2 text-base text-secondary-foreground hover:bg-secondary"
              >
                Volver
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
