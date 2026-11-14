// El panel «Proyecto» del lienzo (fase OC-34): las notas, los todos y los planes del proyecto, que se crean,
// se editan con guardado automático, se marcan, se borran y se envían al compositor. Lo calculable sin React
// está en `knowledge.ts`; aquí solo se pinta y se piden órdenes al núcleo.
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { insertIntoComposer } from "./composerBus";
import { send } from "./core";
import type { Conocimiento } from "./generated/Conocimiento";
import type { TipoConocimiento } from "./generated/TipoConocimiento";
import { IconArrowBack, IconMore } from "./icons";
import { authorLabel, ofType, planProgressOf, planPrompt, preview, todoPrompt } from "./knowledge";
import { IncrementalMarkdown } from "./markdown";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { ScrollArea } from "./ui/ScrollArea";
import { Segmented } from "./ui/Segmented";
import { Tabs } from "./ui/Tabs";

/** La cabecera de un panel: 40 px, como la franja de pestañas. */
const header = "flex h-10 shrink-0 items-center gap-2 border-b border-border px-1.5";

/** Cuánto se espera tras la última tecla para guardar. */
const SAVE_DELAY_MS = 800;

/** El principio del error del núcleo cuando otro cambió la entrada mientras se editaba. */
const STALE_PREFIX = "La entrada cambió";

const KINDS: { id: TipoConocimiento; label: string; placeholder: string; empty: string }[] = [
  { id: "nota", label: "Notas", placeholder: "Nueva nota", empty: "Todavía no hay notas." },
  { id: "todo", label: "Todos", placeholder: "Nuevo todo", empty: "Todavía no hay todos." },
  { id: "plan", label: "Planes", placeholder: "Nuevo plan", empty: "Todavía no hay planes." },
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Guarda una entrada. Devuelve la guardada o el mensaje de error. */
async function saveEntry(entrada: Conocimiento, esperado_ms: number | null): Promise<Conocimiento | string> {
  try {
    const result = await send({ type: "save_knowledge", entrada, esperado_ms });
    if (result.type === "knowledge_saved") return result.entrada;
    if (result.type === "error") return result.message;
    return "Respuesta inesperada del núcleo.";
  } catch (error) {
    return errorText(error);
  }
}

/** El botón «Más» de una entrada: enviarla a la conversación y borrarla, con confirmación. */
function EntryMenu({
  entry,
  conversation,
  onRemoved,
}: {
  entry: Conocimiento;
  conversation: string | null;
  onRemoved: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const items: MenuItem[] = [];
  if (entry.tipo !== "nota") {
    items.push({
      kind: "action",
      label: "Enviar a la conversación",
      testId: "knowledge-send",
      disabled: conversation === null,
      onAction: () => {
        if (!conversation) return;
        insertIntoComposer({ conversation, text: entry.tipo === "todo" ? todoPrompt(entry) : planPrompt(entry) });
      },
    });
  }
  items.push({
    kind: "action",
    label: "Borrar",
    testId: "knowledge-remove",
    destructive: true,
    onAction: () => {
      setProblem(null);
      setConfirming(true);
    },
  });

  const remove = async () => {
    try {
      const result = await send({ type: "remove_knowledge", id: entry.id });
      if (result.type === "error") {
        setProblem(result.message);
        return;
      }
      setConfirming(false);
      onRemoved();
    } catch (error) {
      setProblem(errorText(error));
    }
  };

  return (
    <>
      <IconButton
        ref={trigger}
        label="Más"
        size={24}
        data-testid="knowledge-more"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <IconMore />
      </IconButton>
      {open && <Menu label={`Opciones de «${entry.titulo}»`} anchorRef={trigger} align="end" onClose={() => setOpen(false)} items={items} />}
      {confirming && (
        <Dialog
          title="Borrar"
          testId="knowledge-remove-dialog"
          description={`«${entry.titulo}» se borrará del proyecto. No se puede deshacer.`}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancelar
              </Button>
              <Button variant="destructive" data-autofocus="" data-testid="knowledge-remove-confirm" onClick={() => void remove()}>
                Borrar
              </Button>
            </>
          }
        >
          {problem && (
            <p role="alert" className="text-base text-error">
              {problem}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

/** El Markdown de una nota o un plan, con la misma limpieza que el transcript. */
function MarkdownView({ text }: { text: string }) {
  const html = useMemo(() => new IncrementalMarkdown().render(text), [text]);
  if (!text.trim()) return <p className="text-base text-muted-foreground">Sin texto.</p>;
  return (
    <div
      className="md"
      data-testid="knowledge-view"
      // biome-ignore lint: el renderizador de `markdown.ts` escapa todo el HTML del texto.
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        // Un enlace no debe sacar a la ventana de la app.
        if ((event.target as HTMLElement).closest("a")) event.preventDefault();
      }}
    />
  );
}

/** Una nota o un plan abiertos: título, texto y guardado automático. */
function EntryEditor({
  entry,
  conversation,
  onBack,
}: {
  entry: Conocimiento;
  conversation: string | null;
  onBack: () => void;
}) {
  const [titulo, setTitulo] = useState(entry.titulo);
  const [texto, setTexto] = useState(entry.texto);
  const [mode, setMode] = useState<"editar" | "ver">("editar");
  const [stale, setStale] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** La entrada tal como se leyó, con el `actualizado_ms` del último guardado. */
  const saved = useRef(entry);
  const latest = useRef({ titulo: entry.titulo, texto: entry.texto });
  const dirty = useRef(false);
  const staleRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Los guardados van de uno en uno: cada uno pasa el `actualizado_ms` que devolvió el anterior. */
  const chain = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);

  const save = useCallback((): Promise<void> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirty.current || staleRef.current) return chain.current;
    dirty.current = false;
    chain.current = chain.current.then(async () => {
      const base = saved.current;
      const result = await saveEntry({ ...base, ...latest.current }, base.actualizado_ms);
      if (typeof result !== "string") {
        // Solo cambia la fecha: el texto es el que se está escribiendo.
        saved.current = { ...base, actualizado_ms: result.actualizado_ms };
        if (mounted.current) setProblem(null);
        return;
      }
      if (result.startsWith(STALE_PREFIX)) {
        staleRef.current = true;
        if (mounted.current) setStale(true);
        return;
      }
      // Lo no guardado se vuelve a intentar con la siguiente tecla.
      dirty.current = true;
      if (mounted.current) setProblem(result);
    });
    return chain.current;
  }, []);

  // Al cerrar el panel o volver a la lista, lo pendiente se guarda ya.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void save();
    };
  }, [save]);

  const change = (patch: Partial<{ titulo: string; texto: string }>) => {
    latest.current = { ...latest.current, ...patch };
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  };

  /** Vuelve a leer la entrada y descarta lo no guardado. */
  const reload = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    dirty.current = false;
    try {
      const result = await send({ type: "list_knowledge", espacio: entry.espacio });
      if (result.type === "error") {
        setProblem(result.message);
        return;
      }
      if (result.type !== "knowledge") return;
      const fresh = result.entradas.find((candidate) => candidate.id === entry.id);
      if (!fresh) {
        setProblem("Esta entrada ya no existe.");
        return;
      }
      saved.current = fresh;
      latest.current = { titulo: fresh.titulo, texto: fresh.texto };
      setTitulo(fresh.titulo);
      setTexto(fresh.texto);
      staleRef.current = false;
      setStale(false);
      setProblem(null);
    } catch (error) {
      setProblem(errorText(error));
    }
  };

  const back = () => {
    void save();
    onBack();
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="knowledge-editor">
      <header className={header}>
        <IconButton label="Volver" data-testid="knowledge-back" onClick={back}>
          <IconArrowBack />
        </IconButton>
        <TextInput
          aria-label="Título"
          data-testid="knowledge-title"
          value={titulo}
          onChange={(event) => {
            setTitulo(event.target.value);
            change({ titulo: event.target.value });
          }}
        />
        <Segmented
          label="Modo"
          testId="knowledge-mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: "editar", label: "Editar" },
            { value: "ver", label: "Ver" },
          ]}
        />
        <EntryMenu entry={{ ...saved.current, titulo, texto }} conversation={conversation} onRemoved={onBack} />
      </header>
      {stale && (
        <div
          role="alert"
          data-testid="knowledge-stale"
          className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 text-base text-secondary-foreground"
        >
          <span className="min-w-0 flex-1">La entrada cambió mientras la editabas. Lo que escribas ya no se guarda.</span>
          <Button data-testid="knowledge-reload" onClick={() => void reload()}>
            Recargar
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="shrink-0 border-b border-border px-3 py-2 text-base text-error">
          {problem}
        </p>
      )}
      {mode === "editar" ? (
        <textarea
          aria-label="Texto"
          data-testid="knowledge-text"
          value={texto}
          placeholder="Escribe en Markdown"
          onChange={(event) => {
            setTexto(event.target.value);
            change({ texto: event.target.value });
          }}
          className="min-h-0 w-full flex-1 resize-none bg-transparent p-3 font-mono text-base text-foreground placeholder:text-placeholder outline-none"
        />
      ) : (
        <ScrollArea className="min-h-0 flex-1" viewportClassName="p-3">
          <MarkdownView text={texto} />
        </ScrollArea>
      )}
    </div>
  );
}

/** Una tarjeta de nota o de plan; pulsarla la abre. */
function EntryCard({
  entry,
  conversation,
  agentName,
  onOpen,
  onRemoved,
}: {
  entry: Conocimiento;
  conversation: string | null;
  agentName: (id: string) => string;
  onOpen: () => void;
  onRemoved: () => void;
}) {
  const progress = entry.tipo === "plan" ? planProgressOf(entry.texto) : null;
  const text = preview(entry.texto);
  return (
    <li
      data-testid="knowledge-item"
      className="flex items-start gap-1 rounded-xl border border-card-border bg-card p-1 hover:border-glass-border"
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-default flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left"
      >
        <span className="truncate text-base font-medium text-foreground" data-testid="knowledge-item-title">
          {entry.titulo}
        </span>
        {text && (
          <span className="truncate text-sm text-secondary-foreground" data-testid="knowledge-preview">
            {text}
          </span>
        )}
        <span className="flex gap-2 text-sm text-muted-foreground">
          <span>{authorLabel(entry, agentName)}</span>
          {progress && (
            <span data-testid="knowledge-progress" className="tabular-nums">
              {progress.done} de {progress.total}
            </span>
          )}
        </span>
      </button>
      <EntryMenu entry={entry} conversation={conversation} onRemoved={onRemoved} />
    </li>
  );
}

/** Una fila de todo: casilla, título que se edita en línea y su menú. */
function TodoRow({
  todo,
  conversation,
  agentName,
  onSaved,
  onRemoved,
  onProblem,
}: {
  todo: Conocimiento;
  conversation: string | null;
  agentName: (id: string) => string;
  onSaved: (entry: Conocimiento) => void;
  onRemoved: () => void;
  onProblem: (message: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  /** Escape ya cerró la edición: el `blur` que sigue no guarda. */
  const cancelled = useRef(false);

  const save = async (patch: Partial<Conocimiento>) => {
    const result = await saveEntry({ ...todo, ...patch }, null);
    if (typeof result === "string") onProblem(result);
    else onSaved(result);
  };

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const titulo = editing;
    setEditing(null);
    if (titulo !== null && titulo !== todo.titulo) void save({ titulo });
  };

  return (
    <li data-testid="knowledge-item" data-done={todo.hecho ? "true" : "false"} className="flex min-h-8 items-center gap-2 rounded-lg px-2 hover:bg-secondary">
      <input
        type="checkbox"
        data-testid="knowledge-check"
        aria-label={todo.hecho ? `Marcar «${todo.titulo}» como pendiente` : `Marcar «${todo.titulo}» como hecho`}
        checked={todo.hecho}
        onChange={() => void save({ hecho: !todo.hecho })}
        className="size-3.5 shrink-0 accent-(--primary)"
      />
      {editing !== null ? (
        <TextInput
          aria-label="Título del todo"
          data-testid="knowledge-todo-input"
          autoFocus
          value={editing}
          onChange={(event) => setEditing(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelled.current = true;
              setEditing(null);
            }
          }}
        />
      ) : (
        <button
          type="button"
          data-testid="knowledge-todo-title"
          onClick={() => {
            cancelled.current = false;
            setEditing(todo.titulo);
          }}
          className={`min-w-0 flex-1 cursor-default truncate py-1 text-left text-base ${
            todo.hecho ? "text-muted-foreground line-through" : "text-foreground"
          }`}
        >
          {todo.titulo}
        </button>
      )}
      {todo.agente !== null && editing === null && (
        <span className="shrink-0 text-sm text-muted-foreground">{authorLabel(todo, agentName)}</span>
      )}
      <EntryMenu entry={todo} conversation={conversation} onRemoved={onRemoved} />
    </li>
  );
}

export function KnowledgePanel(props: {
  espacio: string;
  /** La conversación abierta, para «Enviar a la conversación». */
  conversation: string | null;
  /** Sube cuando el núcleo avisa de un cambio en este proyecto. */
  rev: number;
  agentName: (id: string) => string;
}): JSX.Element {
  const { espacio, conversation, rev, agentName } = props;
  const [entries, setEntries] = useState<Conocimiento[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<TipoConocimiento>("nota");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  /** Solo cuenta la respuesta de la última petición. */
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const result = await send({ type: "list_knowledge", espacio });
      if (mine !== request.current) return;
      if (result.type === "knowledge") {
        setEntries(result.entradas);
        setProblem(null);
      } else if (result.type === "error") {
        setProblem(result.message);
      }
    } catch (error) {
      if (mine === request.current) setProblem(errorText(error));
    }
  }, [espacio]);

  // biome-ignore lint: `rev` es justo lo que debe volver a pedirla.
  useEffect(() => {
    void load();
  }, [load, rev]);

  /** Lo que devolvió un guardado, ya en la lista, sin esperar a la siguiente. */
  const put = (entry: Conocimiento) => {
    setEntries((known) => {
      if (!known) return known;
      const index = known.findIndex((candidate) => candidate.id === entry.id);
      if (index < 0) return [...known, entry];
      const next = known.slice();
      next[index] = entry;
      return next;
    });
  };

  const forget = (id: string) => setEntries((known) => known?.filter((candidate) => candidate.id !== id) ?? known);

  const add = async () => {
    const titulo = draft.trim();
    if (!titulo) return;
    const result = await saveEntry(
      { id: "", espacio, tipo: tab, titulo, texto: "", hecho: false, agente: null, creado_ms: 0, actualizado_ms: 0 },
      null,
    );
    if (typeof result === "string") {
      setNotice(result);
      return;
    }
    setNotice(null);
    setDraft("");
    put(result);
  };

  const opened = openId ? entries?.find((entry) => entry.id === openId) : undefined;
  if (opened && opened.tipo !== "todo") {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="knowledge-panel">
        <EntryEditor key={opened.id} entry={opened} conversation={conversation} onBack={() => setOpenId(null)} />
      </div>
    );
  }

  const kind = KINDS.find((candidate) => candidate.id === tab) ?? KINDS[0];
  const list = entries ? ofType(entries, tab) : [];
  // Los todos hechos van al final, sin cambiar el orden entre ellos.
  const shown = tab === "todo" ? [...list.filter((todo) => !todo.hecho), ...list.filter((todo) => todo.hecho)] : list;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="knowledge-panel">
      <header className={header}>
        <Tabs
          label="Notas, todos y planes"
          testId="knowledge-tabs"
          value={tab}
          onChange={(id) => {
            setTab(id as TipoConocimiento);
            setNotice(null);
          }}
          tabs={KINDS.map((candidate) => ({
            id: candidate.id,
            label: `${candidate.label} ${entries ? ofType(entries, candidate.id).length : 0}`,
          }))}
        />
      </header>
      <div className="shrink-0 px-3 pt-3">
        <TextInput
          aria-label={kind.placeholder}
          placeholder={kind.placeholder}
          data-testid="knowledge-add"
          value={draft}
          disabled={entries === null}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void add();
            }
          }}
        />
        {notice && (
          <p role="alert" className="mt-2 text-sm text-error">
            {notice}
          </p>
        )}
      </div>
      <ScrollArea className="min-h-0 flex-1" viewportClassName="p-3">
        {problem && (
          <p className="text-base text-secondary-foreground" data-testid="knowledge-problem">
            {problem}
          </p>
        )}
        {!problem && entries === null && <p className="text-base text-muted-foreground">Cargando…</p>}
        {!problem && entries !== null && shown.length === 0 && (
          <p className="text-base text-muted-foreground" data-testid="knowledge-empty">
            {kind.empty}
          </p>
        )}
        {shown.length > 0 && tab === "todo" && (
          <ul className="flex flex-col gap-0.5" data-testid="knowledge-list">
            {shown.map((todo) => (
              <TodoRow
                key={todo.id}
                todo={todo}
                conversation={conversation}
                agentName={agentName}
                onSaved={put}
                onRemoved={() => forget(todo.id)}
                onProblem={setNotice}
              />
            ))}
          </ul>
        )}
        {shown.length > 0 && tab !== "todo" && (
          <ul className="flex flex-col gap-2" data-testid="knowledge-list">
            {shown.map((entry) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                conversation={conversation}
                agentName={agentName}
                onOpen={() => setOpenId(entry.id)}
                onRemoved={() => forget(entry.id)}
              />
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  );
}
