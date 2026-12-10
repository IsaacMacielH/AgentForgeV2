// Ajustes → Proyectos: las acciones de cada proyecto, comandos que se lanzan con un clic en una terminal. Las guarda
// el núcleo (`set_project_actions`, siempre con la lista entera); esta pantalla las lista y las edita en un diálogo.
import { type JSX, useState } from "react";
import { actionProblem, removeAction, upsertAction } from "./actions";
import { send } from "./core";
import type { AccionProyecto } from "./generated/AccionProyecto";
import type { ArgumentosProveedor } from "./generated/ArgumentosProveedor";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { Espacio } from "./generated/Espacio";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { IconEdit, IconPlus, IconTrash } from "./icons";
import { ProviderArgsSetting } from "./ProviderArgsSetting";
import { PROVEEDORES_CON_ARGUMENTOS, providerArgsFor } from "./providerArgs";
import { Group, Row } from "./Settings";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { useToast } from "./ui/Toast";

function blank(): AccionProyecto {
  return { id: "", nombre: "", comando: "", abrir_url: false };
}

/** El diálogo de crear o cambiar una acción. No se cierra si no vale o si el núcleo la rechaza. */
function ActionEditor({
  espacio,
  initial,
  onClose,
}: {
  espacio: Espacio;
  initial: AccionProyecto;
  onClose: () => void;
}) {
  const [accion, setAccion] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const problem = actionProblem(accion);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    const result = await send({
      type: "set_project_actions",
      espacio: espacio.id,
      acciones: upsertAction(espacio.acciones, {
        ...accion,
        nombre: accion.nombre.trim(),
        comando: accion.comando.trim(),
      }),
    });
    setSaving(false);
    if (result.type === "error") setError(result.message);
    else onClose();
  };

  return (
    <Dialog
      testId="action-dialog"
      title={initial.id === "" ? "Nueva acción" : `Editar ${initial.nombre}`}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button size="md" variant="ghost" data-testid="action-cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button size="md" variant="primary" data-testid="action-save" disabled={saving} onClick={() => void submit()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nombre">
          <TextInput
            data-testid="action-name"
            data-autofocus=""
            value={accion.nombre}
            placeholder="Servidor"
            autoComplete="off"
            onChange={(event) => {
              setAccion({ ...accion, nombre: event.target.value });
              setError(null);
            }}
          />
        </Field>
        <Field label="Comando" hint="Se escribe en una terminal de PowerShell, en la carpeta de la conversación.">
          <TextInput
            data-testid="action-command"
            value={accion.comando}
            placeholder="npm run dev"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(event) => {
              setAccion({ ...accion, comando: event.target.value });
              setError(null);
            }}
          />
        </Field>
        <div className="flex items-center gap-4">
          <p id="action-open-url-label" className="min-w-0 flex-1 text-base text-foreground">
            Abrir en el navegador la dirección que imprima
          </p>
          <Switch
            data-testid="action-open-url"
            aria-labelledby="action-open-url-label"
            checked={accion.abrir_url}
            onChange={(abrir_url) => setAccion({ ...accion, abrir_url })}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-error" data-testid="action-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Ajustes → Proyectos: el proyecto elegido y sus acciones. */
export function ProjectSettings(props: {
  espacios: Espacio[];
  /** El proyecto de la conversación abierta: es el que sale elegido. */
  current: string | null;
  /** Los proveedores, para ofrecer los argumentos extra de este proyecto por CLI. */
  providers: ProviderInfo[];
  /** Los argumentos extra locales guardados, globales y de proyecto. */
  argumentosProveedor: ArgumentosProveedor[];
  disabled: boolean;
  save: (command: Command) => Promise<CommandResult>;
}): JSX.Element {
  const { espacios, current, providers, argumentosProveedor, disabled, save } = props;
  const toast = useToast();
  const projects = espacios
    .filter((espacio) => espacio.carpeta_identidad)
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  const [chosen, setChosen] = useState<string | null>(current);
  const [editing, setEditing] = useState<AccionProyecto | null>(null);
  const espacio = projects.find((project) => project.id === chosen) ?? projects[0];

  if (!espacio) {
    return (
      <p data-testid="projects-empty" className="mt-6 text-base text-secondary-foreground">
        Abre una carpeta para tener un proyecto.
      </p>
    );
  }

  const remove = async (accion: AccionProyecto) => {
    const result = await send({
      type: "set_project_actions",
      espacio: espacio.id,
      acciones: removeAction(espacio.acciones, accion.id),
    });
    if (result.type === "error") toast({ title: `No se pudo borrar ${accion.nombre}`, description: result.message, tone: "error" });
  };

  return (
    // Va dentro de Ajustes → Proyectos, que pone el título de la sección.
    <section data-testid="project-settings" aria-label="Proyectos">
      <div className="mt-6 -ml-2.5">
        <Select
          label="Proyecto"
          testId="project-select"
          value={espacio.id}
          onChange={setChosen}
          options={projects.map((project) => ({ value: project.id, label: project.nombre }))}
        />
      </div>
      <Group title="Acciones" testId="project-actions">
        {espacio.acciones.length === 0 ? (
          <p data-testid="actions-empty" className="px-4 py-3 text-base text-secondary-foreground">
            Todavía no hay acciones en este proyecto.
          </p>
        ) : (
          espacio.acciones.map((accion) => (
            <div key={accion.id} data-testid="action-row" data-name={accion.nombre}>
              <Row
                label={accion.nombre}
                description={<span className="block truncate font-mono text-sm text-muted-foreground">{accion.comando}</span>}
                control={
                  <>
                    <IconButton
                      data-testid="action-edit"
                      label={`Editar ${accion.nombre}`}
                      size={24}
                      onClick={() => setEditing(accion)}
                    >
                      <IconEdit />
                    </IconButton>
                    <IconButton
                      data-testid="action-remove"
                      label={`Borrar ${accion.nombre}`}
                      size={24}
                      onClick={() => void remove(accion)}
                      className="enabled:hover:text-error"
                    >
                      <IconTrash />
                    </IconButton>
                  </>
                }
              />
            </div>
          ))
        )}
      </Group>
      <Button
        variant="ghost"
        data-testid="action-new"
        icon={<IconPlus />}
        onClick={() => setEditing(blank())}
        className="mt-2 -ml-2.5"
      >
        Nueva acción
      </Button>
      <Group title="Argumentos adicionales" testId="project-provider-args">
        {providers
          .filter((provider) => PROVEEDORES_CON_ARGUMENTOS.includes(provider.id))
          .map((provider) => (
            <div key={provider.id} className="px-4 py-3">
              <ProviderArgsSetting
                proveedor={provider.id}
                nombre={provider.nombre}
                espacio={espacio.id}
                valor={providerArgsFor(argumentosProveedor, provider.id, espacio.id)}
                disabled={disabled}
                save={save}
                testIdPrefix={`project-provider-args-${provider.id}`}
              />
            </div>
          ))}
      </Group>
      {editing && <ActionEditor espacio={espacio} initial={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
