import { type JSX, useState } from "react";
import { send } from "./core";
import type { Espacio } from "./generated/Espacio";
import type { ServidorMcp } from "./generated/ServidorMcp";
import { IconEdit, IconPlus, IconTrash } from "./icons";
import { emptyForm, fromForm, type McpForm, reaches, toForm } from "./mcp";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";

const area =
  "block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 font-mono text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border";

function McpEditor({
  initial,
  espacios,
  onClose,
}: {
  initial: McpForm;
  espacios: Espacio[];
  onClose: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const res = fromForm(form);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSaving(true);
    const result = await send({ type: "save_mcp_server", servidor: res.server });
    setSaving(false);
    if (result.type === "error") {
      setError(result.message);
    } else {
      onClose();
    }
  };

  return (
    <Dialog
      testId="mcp-dialog"
      title={initial.id === "" ? "Añadir servidor" : `Editar ${initial.nombre}`}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button size="md" variant="ghost" data-testid="mcp-cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="md"
            variant="primary"
            data-testid="mcp-save"
            disabled={saving}
            onClick={() => void submit()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nombre">
          <TextInput
            data-testid="mcp-name"
            data-autofocus=""
            value={form.nombre}
            placeholder="notas"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(event) => {
              setForm({ ...form, nombre: event.target.value });
              setError(null);
            }}
          />
        </Field>

        <div>
          <Segmented
            label="Tipo"
            testId="mcp-kind"
            value={form.tipo}
            onChange={(val) => {
              setForm({ ...form, tipo: val as "local" | "remoto" });
              setError(null);
            }}
            options={[
              { value: "local", label: "Local" },
              { value: "remoto", label: "Remoto" },
            ]}
          />
        </div>

        {form.tipo === "local" ? (
          <>
            <Field
              label="Comando"
              hint="Como lo escribirías en una terminal: npx -y @acme/servidor --modo x"
            >
              <TextInput
                data-testid="mcp-command"
                value={form.comando}
                placeholder="npx -y @acme/servidor --modo x"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                onChange={(event) => {
                  setForm({ ...form, comando: event.target.value });
                  setError(null);
                }}
              />
            </Field>
            <Field
              label="Variables de entorno"
              hint="Una por línea: NOMBRE=valor"
            >
              <textarea
                data-testid="mcp-pairs"
                rows={4}
                value={form.pares}
                placeholder="CLAVE=valor"
                className={area}
                onChange={(event) => {
                  setForm({ ...form, pares: event.target.value });
                  setError(null);
                }}
              />
            </Field>
          </>
        ) : (
          <>
            <Field label="Dirección">
              <TextInput
                data-testid="mcp-url"
                value={form.url}
                placeholder="https://api.ejemplo.com/mcp"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                onChange={(event) => {
                  setForm({ ...form, url: event.target.value });
                  setError(null);
                }}
              />
            </Field>
            <Field
              label="Cabeceras"
              hint="Una por línea: NOMBRE=valor"
            >
              <textarea
                data-testid="mcp-pairs"
                rows={4}
                value={form.pares}
                placeholder="Authorization=Bearer token"
                className={area}
                onChange={(event) => {
                  setForm({ ...form, pares: event.target.value });
                  setError(null);
                }}
              />
            </Field>
          </>
        )}

        <div>
          <p className="text-base text-foreground">Ámbito</p>
          <div className="-ml-2.5">
            <Select
              label="Ámbito"
              testId="mcp-scope"
              value={form.espacio ?? ""}
              onChange={(value) => {
                setForm({ ...form, espacio: value === "" ? null : value });
                setError(null);
              }}
              options={[
                { value: "", label: "Todos los proyectos" },
                ...espacios.map((espacio) => ({ value: espacio.id, label: espacio.nombre })),
              ]}
            />
          </div>
        </div>

        <p className="text-sm text-muted-foreground">
          Los valores se guardan en este equipo sin cifrar. Un servidor MCP puede hacer cosas que la CLI no controla: añade solo los que conozcas.
        </p>

        {error && (
          <p role="alert" data-testid="mcp-error" className="text-sm text-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function RemoveDialog({
  servidor,
  onClose,
}: {
  servidor: ServidorMcp;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const remove = async () => {
    setRemoving(true);
    const result = await send({ type: "remove_mcp_server", id: servidor.id });
    setRemoving(false);
    if (result.type === "error") setError(result.message);
    else onClose();
  };

  return (
    <Dialog
      testId="mcp-remove-dialog"
      title={`¿Borrar ${servidor.nombre}?`}
      description="No se puede deshacer."
      onClose={onClose}
      footer={
        <>
          <Button size="md" data-autofocus="" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="md"
            variant="destructive"
            data-testid="mcp-remove-confirm"
            disabled={removing}
            onClick={() => void remove()}
          >
            Borrar
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/** Ajustes → Servidores MCP: alta, edición y estado de los servidores del usuario. */
export function McpSettings(props: {
  servidores: ServidorMcp[];
  espacios: Espacio[];
}): JSX.Element {
  const { servidores, espacios } = props;
  const [editing, setEditing] = useState<McpForm | null>(null);
  const [removing, setRemoving] = useState<ServidorMcp | null>(null);

  const list = [...servidores].sort((a, b) => a.nombre.localeCompare(b.nombre));

  const scopeOf = (servidor: ServidorMcp) =>
    servidor.espacio === null
      ? "Todos los proyectos"
      : (espacios.find((espacio) => espacio.id === servidor.espacio)?.nombre ?? "Un proyecto que ya no está");

  return (
    <section data-testid="mcp-settings">
      <p className="mt-3 text-base text-secondary-foreground">
        Herramientas extra para tus agentes. AgentForge se las pasa a Claude, Codex y OpenCode en cada turno; a Agy, no.
      </p>

      <div className="mt-6 rounded-xl border border-card-border">
        {list.length > 0 ? (
          <ul data-testid="mcp-servers" className="divide-y divide-border">
            {list.map((servidor) => {
              const detail =
                servidor.transporte.tipo === "local"
                  ? [servidor.transporte.comando, ...servidor.transporte.args].join(" ")
                  : servidor.transporte.url;

              return (
                <li
                  key={servidor.id}
                  data-testid="mcp-server"
                  data-name={servidor.nombre}
                  className="flex items-center gap-4 px-4 py-3"
                >
                  <Switch
                    data-testid="mcp-toggle"
                    aria-label="Activo"
                    checked={servidor.activo}
                    onChange={(checked) => {
                      void send({
                        type: "save_mcp_server",
                        servidor: { ...servidor, activo: checked },
                      });
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-mono font-medium text-foreground">{servidor.nombre}</span>
                      <span className="text-compact text-secondary-foreground">
                        {servidor.transporte.tipo === "local" ? "Local" : "Remoto"}
                      </span>
                      <span className="text-compact text-muted-foreground">·</span>
                      <span className="text-compact text-secondary-foreground">{reaches(servidor)}</span>
                      <span className="text-compact text-muted-foreground">·</span>
                      <span className="text-compact text-muted-foreground">{scopeOf(servidor)}</span>
                    </div>
                    <p className="mt-0.5 truncate text-compact text-muted-foreground">{detail}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <IconButton
                      data-testid="mcp-edit"
                      label={`Editar ${servidor.nombre}`}
                      size={24}
                      onClick={() => setEditing(toForm(servidor))}
                    >
                      <IconEdit />
                    </IconButton>
                    <IconButton
                      data-testid="mcp-remove"
                      label={`Borrar ${servidor.nombre}`}
                      size={24}
                      onClick={() => setRemoving(servidor)}
                      className="enabled:hover:text-error"
                    >
                      <IconTrash />
                    </IconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p data-testid="mcp-empty" className="px-4 py-3 text-base text-muted-foreground">
            Todavía no hay ninguno.
          </p>
        )}
      </div>

      <Button
        variant="ghost"
        data-testid="mcp-new"
        icon={<IconPlus />}
        onClick={() => setEditing(emptyForm())}
        className="mt-2 -ml-2.5"
      >
        Añadir servidor
      </Button>

      {editing && (
        <McpEditor
          initial={editing}
          espacios={espacios}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && (
        <RemoveDialog
          servidor={removing}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}
