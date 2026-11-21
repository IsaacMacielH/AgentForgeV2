// La pestaña Miembros del panel de Anthill (AH-12): quién hay, qué hace cada uno y si el enjambre
// espera al usuario. Solo pinta: las reglas viven en `anthillMembers.ts` y la conversación de cada
// miembro se abre con el mismo `select` que la barra lateral. La pestaña no pide nada al núcleo: se
// actualiza con los eventos que ya llegan (anthill_changed, board_posted y los mensajes del hilo).
//
// Se llama `AnthillMiembros.tsx` y no `AnthillMembers.tsx`, como decía la ficha: en Windows ambos
// nombres solo se diferencian por mayúsculas de `anthillMembers.ts`, y la resolución de módulos no
// los distingue. Lo mismo pasó en AH-11 con `AnthillTablero.tsx` frente a `anthillBoard.ts`.
import { type JSX, useMemo, useState } from "react";
import {
  briefOf,
  channelsLabel,
  doingNow,
  entryCount,
  lastPostOf,
  type MemberEntry,
  needsYou,
  searchEntries,
  searchMembers,
  type Sections,
  sections,
  stateLabel,
} from "./anthillMembers";
import { modelKey } from "./anthill";
import { IconBranch, IconChevronDown } from "./icons";
import type { EstadoMiembro } from "./generated/EstadoMiembro";
import type { Hormiguero } from "./generated/Hormiguero";
import type { Miembro } from "./generated/Miembro";
import type { PostTablero } from "./generated/PostTablero";
import type { Thread } from "./store";
import { ScrollArea } from "./ui/ScrollArea";
import { TextInput } from "./ui/Field";
import { Tooltip } from "./ui/Tooltip";

/**
 * El punto de estado de un miembro, como el de una conversación en la barra lateral: relleno en el
 * token de éxito para quien trabaja, hueco para quien espera, atenuado para detenido y retirado.
 */
const DOT_CLASS: Record<EstadoMiembro, string> = {
  trabajando: "bg-success animate-pulse",
  // En cola (AH-26): el mismo punto que detenido, no el de quien trabaja.
  en_cola: "bg-muted-foreground opacity-50",
  esperando: "border border-muted-foreground",
  detenido: "bg-muted-foreground opacity-50",
  eliminado: "bg-muted-foreground opacity-50",
};

/** La CLI de un miembro y su modelo, como se escriben en las herramientas del núcleo. */
function modelOf(m: Miembro): string {
  return modelKey({ agente: m.agente, modelo: m.modelo, esfuerzo: null });
}

/** La fila del coordinador: «Te necesita» si el enjambre espera al usuario, y si no, su último mensaje. */
function CoordinatorRow({
  hormiguero,
  posts,
  onOpen,
}: {
  hormiguero: Hormiguero;
  posts: PostTablero[];
  onOpen: (conversation: string) => void;
}): JSX.Element {
  const coordinador = hormiguero.miembros.find((miembro) => miembro.papel === "coordinador");
  if (!coordinador) return <></>;
  const avisa = needsYou(hormiguero);
  const ultimo = lastPostOf(posts, coordinador.nombre);
  return (
    <button
      type="button"
      data-testid="anthill-member-row"
      data-name="coordinator"
      data-state={coordinador.estado}
      onClick={() => onOpen(hormiguero.coordinador)}
      className="flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-secondary"
    >
      <span className="flex w-full items-center gap-2 text-base">
        <span className={`min-w-0 truncate font-medium ${avisa ? "text-warning" : "text-foreground"}`}>
          {avisa ? "Te necesita" : "Coordinador"}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{modelOf(coordinador)}</span>
          {coordinador.ultimo_post !== null && <span>#{coordinador.ultimo_post}</span>}
        </span>
      </span>
      {(avisa || ultimo !== null) && (
        <span className="truncate text-sm text-secondary-foreground">
          {avisa ? "Espera tu respuesta en el chat" : ultimo?.texto}
        </span>
      )}
    </button>
  );
}

/**
 * La fila de un worker: punto de estado, nombre, etiqueta y modelo en la primera línea; su encargo
 * debajo; y en «ACTIVOS» lo que hace ahora, o su último mensaje en las demás secciones. La de un
 * ayudante (AH-17) va igual pero sangrada, colgada de su worker.
 */
function WorkerRow({
  m,
  posts,
  thread,
  active,
  sangrado = false,
  onOpen,
}: {
  m: Miembro;
  posts: PostTablero[];
  thread: Thread | undefined;
  /** Si va en «ACTIVOS»: la tercera línea es lo que hace ahora, y no su último mensaje. */
  active: boolean;
  /** Si es un ayudante: la fila se sangra bajo quien lo añadió (AH-17). */
  sangrado?: boolean;
  onOpen: (conversation: string) => void;
}): JSX.Element {
  const encargo = briefOf(posts, m);
  const ultimo = lastPostOf(posts, m.nombre);
  const ahora = doingNow(thread);
  const detalle = active ? ahora : ultimo?.texto ?? null;
  const canales = channelsLabel(m);
  return (
    <button
      type="button"
      data-testid="anthill-member-row"
      data-name={m.nombre}
      data-added-by={m.anadido_por}
      data-state={m.estado}
      onClick={() => {
        if (m.conversacion !== null) onOpen(m.conversacion);
      }}
      className={`flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-secondary ${sangrado ? "ml-3" : ""}`}
    >
      <span className="flex w-full items-center gap-2 text-base">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT_CLASS[m.estado]}`} />
        <span className={`min-w-0 truncate font-medium text-foreground ${m.eliminado ? "line-through" : ""}`}>
          @{m.nombre}
        </span>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{stateLabel(m)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {m.worktree !== null && (
            <Tooltip content={m.worktree}>
              <span className="flex shrink-0 items-center">
                <IconBranch size={14} />
              </span>
            </Tooltip>
          )}
          <span className="truncate">{modelOf(m)}</span>
          {m.ultimo_post !== null && <span>#{m.ultimo_post}</span>}
        </span>
      </span>
      {encargo !== null && <span className="truncate pl-4 text-sm text-secondary-foreground">{encargo}</span>}
      {canales !== null && (
        <span data-testid="anthill-member-channels" className="truncate pl-4 text-sm text-muted-foreground">
          Canales: {canales}
        </span>
      )}
      {detalle !== null && (
        <span className={`truncate pl-4 text-sm ${active ? "shimmer" : "text-muted-foreground"}`}>{detalle}</span>
      )}
    </button>
  );
}

/** Una sección: su título en versalitas con su número, plegable solo «RETIRADOS». Vacía, no se pinta. */
function Section({
  id,
  title,
  count,
  folded = false,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  /** Cuántos hay dentro, ayudantes incluidos: decide si la sección se pinta y su número. */
  count: number;
  folded?: boolean;
  onToggle?: () => void;
  children: JSX.Element;
}): JSX.Element | null {
  if (count === 0) return null;
  const label = (
    <span className="text-xs font-medium tracking-wider text-muted-foreground">
      {title} <span className="tabular-nums">{count}</span>
    </span>
  );
  return (
    <section data-testid={`anthill-section-${id}`} className="flex flex-col gap-1">
      {onToggle ? (
        <button
          type="button"
          data-testid="anthill-retired-toggle"
          aria-expanded={!folded}
          onClick={onToggle}
          className="flex h-7 items-center gap-1 rounded-lg px-3 text-left hover:bg-secondary"
        >
          {label}
          <IconChevronDown className="chevron shrink-0 text-muted-foreground" style={{ transform: folded ? "rotate(-90deg)" : undefined }} />
        </button>
      ) : (
        <h4 className="flex h-7 items-center px-3">{label}</h4>
      )}
      {!folded && children}
    </section>
  );
}

/** La pestaña Miembros: el coordinador, las secciones de workers y el buscador. */
export function AnthillMiembros({
  hormiguero,
  posts,
  threads,
  onOpen,
}: {
  hormiguero: Hormiguero;
  posts: PostTablero[];
  /** Los hilos ya abiertos: de ahí sale lo que hace ahora un worker en marcha. No se piden por esto. */
  threads: Record<string, Thread>;
  /** Abre la conversación de un miembro, como al pulsarla en la barra lateral. */
  onOpen: (conversation: string) => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  // «RETIRADOS» nace plegada.
  const [retiredOpen, setRetiredOpen] = useState(false);

  const secs: Sections = useMemo(() => sections(hormiguero), [hormiguero]);
  const active = useMemo(() => searchEntries(secs.active, query), [secs.active, query]);
  const standingBy = useMemo(() => searchEntries(secs.standingBy, query), [secs.standingBy, query]);
  const team = useMemo(() => searchEntries(secs.team, query), [secs.team, query]);
  const retired = useMemo(() => searchMembers(secs.retired, query), [secs.retired, query]);
  const coordinatorShown = useMemo(
    () => searchMembers([secs.coordinator], query).length > 0,
    [secs.coordinator, query],
  );

  const fila = (m: Miembro, enActivo: boolean, sangrado: boolean) => (
    <WorkerRow
      key={m.nombre}
      m={m}
      posts={posts}
      thread={m.conversacion !== null ? threads[m.conversacion] : undefined}
      active={enActivo}
      sangrado={sangrado}
      onOpen={onOpen}
    />
  );

  // La entrada de un worker: su fila y debajo, sangradas, las de sus ayudantes (AH-17).
  const grupo = (entry: MemberEntry, enActivo: boolean) => [
    fila(entry.miembro, enActivo, false),
    ...entry.ayudantes.map((a) => fila(a, a.estado === "trabajando", true)),
  ];

  const empty =
    !coordinatorShown && active.length === 0 && standingBy.length === 0 && team.length === 0 && retired.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="anthill-miembros">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-2">
        <TextInput
          data-testid="anthill-members-search"
          aria-label="Buscar miembros"
          placeholder="Buscar"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="flex-1"
        />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {empty ? (
          <div className="p-8 text-center text-sm text-muted-foreground">Ningún miembro con ese nombre</div>
        ) : (
          <div className="flex flex-col gap-2 p-2">
            {coordinatorShown && <CoordinatorRow hormiguero={hormiguero} posts={posts} onOpen={onOpen} />}
            <Section id="activos" title="ACTIVOS" count={entryCount(active)}>
              <>{active.flatMap((entry) => grupo(entry, true))}</>
            </Section>
            <Section id="espera" title="EN ESPERA" count={entryCount(standingBy)}>
              <>{standingBy.flatMap((entry) => grupo(entry, false))}</>
            </Section>
            <Section id="equipo" title="EQUIPO" count={entryCount(team)}>
              <>{team.flatMap((entry) => grupo(entry, false))}</>
            </Section>
            <Section
              id="retirados"
              title="RETIRADOS"
              count={retired.length}
              folded={!retiredOpen}
              onToggle={() => setRetiredOpen((open) => !open)}
            >
              <>{retired.map((m) => fila(m, false, false))}</>
            </Section>
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
