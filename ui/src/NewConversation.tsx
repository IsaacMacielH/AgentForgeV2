import { HomeMark } from "./Home";
import { IconFolder, IconFolderPlus, IconPlus } from "./icons";
import type { Project } from "./projects";
import { Button } from "./ui/Button";
import { ScrollArea } from "./ui/ScrollArea";

/**
 * Dónde empieza la conversación nueva: uno de los proyectos conocidos o cualquier otra carpeta. Tiene la
 * forma del inicio (inventory.md, 5): la marca atenuada, el saludo y el brillo radial.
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
  onChat,
  onCancel,
}: {
  projects: Project[];
  connecting: boolean;
  disabled: boolean;
  onProject: (project: Project) => void;
  onFolder: () => void;
  /** Empieza un chat: sin proyecto, en una carpeta propia que pone el núcleo. */
  onChat: () => void;
  /** Sin conversación a la que volver, no hay «Volver». */
  onCancel?: () => void;
}) {
  return (
    <div className="home-glow flex min-h-0 flex-1 flex-col items-center justify-center p-8" data-testid="empty">
      <div className="flex w-full max-w-lg min-h-0 flex-col items-center">
        <HomeMark />
        <h2 className="axes-ui mt-14 text-center text-3xl font-normal tracking-[-0.36px]">
          {connecting ? "Conectando con el núcleo…" : "¿En qué proyecto trabajamos?"}
        </h2>
        {!connecting && projects.length > 0 && (
          <ScrollArea className="mt-6 w-full" viewportClassName="max-h-[40vh]">
            <ul aria-label="Proyectos" className="flex flex-col gap-px">
              {projects.map((project) => (
                <li key={project.espacio.id}>
                  <button
                    type="button"
                    data-testid="project-choice"
                    data-project={project.espacio.id}
                    disabled={disabled}
                    onClick={() => onProject(project)}
                    className="flex h-8 w-full cursor-default items-center gap-2 rounded-lg px-2.5 text-left text-base text-secondary-foreground enabled:hover:bg-secondary enabled:hover:text-foreground focus-visible:bg-secondary focus-visible:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <IconFolder className="shrink-0" />
                    <span className="shrink-0 truncate">{project.espacio.nombre}</span>
                    <span className="min-w-0 truncate font-mono text-sm text-muted-foreground">{project.carpeta}</span>
                  </button>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
        {!connecting && (
          <div className="mt-6 flex items-center justify-center gap-2">
            <Button size="md" data-testid="open-folder" disabled={disabled} icon={<IconFolderPlus />} onClick={onFolder}>
              {projects.length > 0 ? "Elegir otra carpeta…" : "Abrir una carpeta"}
            </Button>
            <Button size="md" data-testid="choose-chat" disabled={disabled} icon={<IconPlus />} onClick={onChat}>
              Chat sin proyecto
            </Button>
            {onCancel && (
              <Button size="md" variant="ghost" data-testid="new-cancel" onClick={onCancel}>
                Volver
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
