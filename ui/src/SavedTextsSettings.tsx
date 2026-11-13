// Ajustes → Comandos y snippets: los mensajes guardados que se usan con «/» al empezar a escribir y los textos que
// se insertan con «#». Los guarda el núcleo
// (`save_saved_text`, `remove_saved_text`); esta pantalla solo los lista, los edita en un diálogo y pide borrar.
import { type JSX, useState } from "react";
import { send } from "./core";
import type { Espacio } from "./generated/Espacio";
import type { TextoGuardado } from "./generated/TextoGuardado";
import type { TipoTexto } from "./generated/TipoTexto";
import { IconEdit, IconPlus, IconTrash } from "./icons";
import { validName } from "./savedTexts";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";

/** Cómo se nombra y se escribe cada tipo. */
const KINDS: Record<
  TipoTexto,
  { prefix: "/" | "#"; tab: string; one: string; empty: JSX.Element; bodyPlaceholder: string }
> = {
  comando: {
    prefix: "/",
    tab: "Comandos",
    one: "comando",
    empty: (
      <>
        Todavía no hay comandos. Un comando es un mensaje guardado: escribe <code className="font-mono">/</code> al
        empezar un mensaje para usarlo.
      </>
    ),
    bodyPlaceholder: "Revisa $ARGUMENTS y dime qué cambiarías",
  },
  snippet: {
    prefix: "#",
    tab: "Snippets",
    one: "snippet",
    empty: (
      <>
        Todavía no hay snippets. Un snippet es un texto que se inserta al escribir{" "}
        <code className="font-mono">#</code> y su nombre.
      </>
    ),
    bodyPlaceholder: "El texto que se inserta en el mensaje",
  },
};

/** Valor del ámbito «Todos los proyectos» en el `Select`. */
const ALL = "";

/** Un campo de varias líneas: el mismo pozo que los de una línea, con radio 12, como en Roles. */
const area =
  "block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 font-mono text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border";
const caption = "text-base text-foreground";

const NAME_RULE = "De 1 a 32 caracteres: minúsculas, cifras y guiones, sin empezar por guion.";

function blank(tipo: TipoTexto): TextoGuardado {
  return { id: "", tipo, nombre: "", descripcion: "", texto: "", espacio: null };
}

/** El diálogo de crear o cambiar un texto. No se cierra si el núcleo lo rechaza. */
function SavedTextEditor({
  initial,
  espacios,
  onClose,
}: {
  initial: TextoGuardado;
  espacios: Espacio[];
  onClose: () => void;
}) {
  const kind = KINDS[initial.tipo];
  const [texto, setTexto] = useState(initial);
  const [touched, setTouched] = useState(initial.id !== "");
  const [coreError, setCoreError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameError = touched && !validName(texto.nombre) ? NAME_RULE : undefined;

  const submit = async () => {
    setTouched(true);
    if (!validName(texto.nombre)) return;
    setSaving(true);
    const result = await send({ type: "save_saved_text", texto });
    setSaving(false);
    if (result.type === "error") setCoreError(result.message);
    else onClose();
  };

  return (
    <Dialog
      testId="saved-text-dialog"
      title={initial.id === "" ? `Nuevo ${kind.one}` : `Editar ${kind.prefix}${initial.nombre}`}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button size="md" variant="ghost" data-testid="saved-text-cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="md"
            variant="primary"
            data-testid="saved-text-save"
            disabled={saving}
            onClick={() => void submit()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nombre" error={nameError ?? coreError ?? undefined}>
          <TextInput
            data-testid="saved-text-name"
            data-autofocus=""
            value={texto.nombre}
            placeholder="revisar"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(event) => {
              setTexto({ ...texto, nombre: event.target.value });
              setTouched(true);
              setCoreError(null);
            }}
          />
        </Field>
        <Field label="Descripción">
          <TextInput
            data-testid="saved-text-description"
            value={texto.descripcion}
            placeholder="Revisa el cambio antes de confirmarlo"
            onChange={(event) => setTexto({ ...texto, descripcion: event.target.value })}
          />
        </Field>
        <Field
          label="Texto"
          hint={texto.tipo === "comando" ? "$ARGUMENTS se sustituye por lo que escribas detrás del nombre" : undefined}
        >
          <textarea
            data-testid="saved-text-body"
            rows={8}
            value={texto.texto}
            placeholder={kind.bodyPlaceholder}
            onChange={(event) => setTexto({ ...texto, texto: event.target.value })}
            className={area}
          />
        </Field>
        <div>
          <p className={caption}>Ámbito</p>
          <div className="-ml-2.5">
            <Select
              label="Ámbito"
              testId="saved-text-scope"
              value={texto.espacio ?? ALL}
              onChange={(value) => setTexto({ ...texto, espacio: value === ALL ? null : value })}
              options={[
                { value: ALL, label: "Todos los proyectos" },
                ...espacios.map((espacio) => ({ value: espacio.id, label: espacio.nombre })),
              ]}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** Pide confirmación antes de borrar. */
function RemoveDialog({ texto, onClose }: { texto: TextoGuardado; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const name = `${KINDS[texto.tipo].prefix}${texto.nombre}`;
  const remove = async () => {
    const result = await send({ type: "remove_saved_text", id: texto.id });
    if (result.type === "error") setError(result.message);
    else onClose();
  };
  return (
    <Dialog
      testId="saved-text-remove-dialog"
      title={`¿Borrar ${name}?`}
      description="No se puede deshacer."
      onClose={onClose}
      footer={
        <>
          <Button size="md" data-autofocus="" onClick={onClose}>
            Cancelar
          </Button>
          <Button size="md" variant="destructive" data-testid="saved-text-remove-confirm" onClick={() => void remove()}>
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

/** Ajustes → Comandos y snippets: la lista del tipo elegido y sus diálogos. */
export function SavedTextsSettings(props: {
  textos: TextoGuardado[];
  /** Los proyectos, para elegir el ámbito. */
  espacios: Espacio[];
  /** Qué tipos gestiona esta pantalla. Con más de uno, un `Segmented` elige cuál se lista y cuál se crea. */
  tipos: TipoTexto[];
}): JSX.Element {
  const { textos, espacios, tipos } = props;
  const [tipo, setTipo] = useState<TipoTexto>(tipos[0] ?? "comando");
  const [editing, setEditing] = useState<TextoGuardado | null>(null);
  const [removing, setRemoving] = useState<TextoGuardado | null>(null);
  const kind = KINDS[tipo];
  const list = textos
    .filter((texto) => texto.tipo === tipo)
    .sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));
  const scopeOf = (texto: TextoGuardado) =>
    texto.espacio === null
      ? "Todos los proyectos"
      : (espacios.find((espacio) => espacio.id === texto.espacio)?.nombre ?? "Un proyecto que ya no está");

  return (
    // Va dentro de Ajustes → Comandos y snippets, que pone el título de la sección.
    <section data-testid="saved-texts-settings" aria-label={kind.tab}>
      {tipos.length > 1 && (
        <div className="mt-6">
          <Segmented
            label="Tipo"
            testId="saved-text-kind"
            value={tipo}
            onChange={setTipo}
            options={tipos.map((value) => ({ value, label: KINDS[value].tab }))}
          />
        </div>
      )}
      <div className="mt-6 rounded-xl border border-card-border">
        {list.length > 0 ? (
          <ul data-testid="saved-texts" className="divide-y divide-border">
            {list.map((texto) => {
              const name = `${kind.prefix}${texto.nombre}`;
              return (
                <li
                  key={texto.id}
                  data-testid="saved-text-row"
                  data-name={texto.nombre}
                  className="flex items-center gap-3 px-4 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex min-w-0 items-baseline gap-2 text-base">
                      <span className="truncate font-mono text-foreground">{name}</span>
                      <span className="min-w-0 truncate text-compact text-muted-foreground">{scopeOf(texto)}</span>
                    </p>
                    {texto.descripcion && (
                      <p className="truncate text-compact text-muted-foreground">{texto.descripcion}</p>
                    )}
                  </div>
                  <IconButton
                    data-testid="saved-text-edit"
                    label={`Editar ${name}`}
                    size={24}
                    onClick={() => setEditing(texto)}
                  >
                    <IconEdit />
                  </IconButton>
                  <IconButton
                    data-testid="saved-text-remove"
                    label={`Borrar ${name}`}
                    size={24}
                    onClick={() => setRemoving(texto)}
                    className="enabled:hover:text-error"
                  >
                    <IconTrash />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        ) : (
          <p data-testid="saved-texts-empty" className="px-4 py-3 text-base text-secondary-foreground">
            {kind.empty}
          </p>
        )}
      </div>
      <Button
        variant="ghost"
        data-testid="saved-text-new"
        icon={<IconPlus />}
        onClick={() => setEditing(blank(tipo))}
        className="mt-2 -ml-2.5"
      >
        Nuevo {kind.one}
      </Button>
      {editing && <SavedTextEditor initial={editing} espacios={espacios} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog texto={removing} onClose={() => setRemoving(null)} />}
    </section>
  );
}
