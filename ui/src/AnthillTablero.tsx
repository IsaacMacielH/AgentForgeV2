// La pestaña Tablero del panel de Anthill (AH-11): los mensajes del hormiguero como un chat sobrio.
// Solo pinta: las reglas viven en `anthillBoard.ts` y el cuerpo usa el mismo renderizador que el hilo.
//
// Se llama `AnthillTablero.tsx` y no `AnthillBoard.tsx`, como decía la ficha: en Windows ambos nombres
// solo se diferencian por mayúsculas de `anthillBoard.ts`, y la resolución de módulos no los distingue.
import { Fragment, type JSX, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addressedTo,
  type Filter,
  filterPosts,
  firstUnread,
  groupPosts,
  isNameChar,
  pieces,
  postCounts,
  postsOfCanal,
} from "./anthillBoard";
import { IncrementalMarkdown } from "./markdown";
import { IconArrowDown, IconFilter } from "./icons";
import type { Canal } from "./generated/Canal";
import type { Miembro } from "./generated/Miembro";
import type { PostTablero } from "./generated/PostTablero";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { Popover } from "./ui/Popover";
import { ScrollArea } from "./ui/ScrollArea";
import { Select, type SelectOption } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { TextInput } from "./ui/Field";
import { Tooltip } from "./ui/Tooltip";

/** Más de esto, plegado con «Ver más». */
const FOLD_LINES = 12;
/** Cuánto se puede estar por debajo del final sin soltar «Seguir». */
const FOLLOW_PX = 32;
/** Cuánto dura el resalte de un mensaje al que llevó un #seq. */
const HIGHLIGHT_MS = 1500;

/** El resalte de una mención y la píldora de un #seq: van dentro del HTML del cuerpo, no en JSX. */
const MENTION_CLASS = "rounded-sm bg-secondary px-1 font-medium text-foreground";
const SEQ_CLASS = "cursor-default rounded-md bg-secondary px-1.5 py-0.5 text-sm font-medium text-foreground";

/** La hora local («12:46»), con la fecha si no es de hoy («16 nov, 12:46»). */
export function horaDe(ms: number): string {
  const date = new Date(ms);
  const hora = date.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return hora;
  return `${date.toLocaleDateString("es", { day: "numeric", month: "short" })}, ${hora}`;
}

/**
 * El cuerpo de un mensaje: el Markdown del renderizador del hilo y, dentro de su texto, las menciones
 * resaltadas y los `#seq` como botón. El texto del agente es un dato: el renderizador escapa su HTML,
 * y lo que se añade aquí lo crea el documento, no el mensaje.
 */
function bodyHtml(text: string, names: string[], head: number): string {
  const box = document.createElement("div");
  box.innerHTML = new IncrementalMarkdown().render(text);
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest("pre, code, a") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  for (const node of nodes) {
    const parts = pieces(node.data, names, head);
    if (parts.every((part) => part.kind === "text")) continue;
    const raw = node.data;
    const fragment = document.createDocumentFragment();
    let at = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.kind === "text") {
        fragment.append(raw.slice(at, at + part.text.length));
        at += part.text.length;
      } else if (part.kind === "seq") {
        let end = at + 1;
        while (end < raw.length && raw[end] >= "0" && raw[end] <= "9") end += 1;
        const button = document.createElement("button");
        button.type = "button";
        button.className = SEQ_CLASS;
        button.dataset.gotoSeq = String(part.seq);
        button.setAttribute("aria-label", `Ir al mensaje ${part.seq}`);
        button.textContent = raw.slice(at, end);
        fragment.append(button);
        at = end;
      } else {
        const from = at;
        at += 1; // la «@»
        while (at < raw.length && isNameChar(raw[at])) at += 1;
        const mention = document.createElement("span");
        mention.className = MENTION_CLASS;
        mention.textContent = raw.slice(from, at);
        fragment.append(mention);
        // Un grupo numerado nombra a varios con una sola «@base»: una sola raya en el texto.
        while (parts[i + 1]?.kind === "mention") i += 1;
      }
    }
    node.replaceWith(fragment);
  }
  return box.innerHTML;
}

/** El cuerpo de un mensaje, ya troceado. Se recuerda mientras no cambien su texto o el tablero. */
const Body = memo(function Body({
  text,
  names,
  head,
  onSeq,
}: {
  text: string;
  names: string[];
  head: number;
  onSeq: (seq: number) => void;
}) {
  const html = useMemo(() => bodyHtml(text, names, head), [text, names, head]);
  return (
    <div
      className="md"
      // biome-ignore lint: el renderizador de `markdown.ts` escapa todo el HTML, y lo añadido lo crea el documento.
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        // Un enlace no debe sacar de la ventana; el #seq lleva a su mensaje.
        if (target.closest("a")) event.preventDefault();
        const pill = target.closest<HTMLElement>("[data-goto-seq]");
        if (!pill) return;
        event.preventDefault();
        onSeq(Number(pill.dataset.gotoSeq));
      }}
    />
  );
});

/** Una etiqueta de tipo de mensaje. */
function Etiqueta({ texto }: { texto: string }) {
  return (
    <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-secondary-foreground">{texto}</span>
  );
}

/** La ficha del canal de un mensaje: el mismo aire que `Etiqueta`, y elegirla cambia la franja. */
function CanalFicha({
  canal,
  tema,
  onChoose,
}: {
  canal: string;
  /** El tema del canal, si lo tiene y no es vacío. */
  tema: string | null;
  onChoose: (canal: string) => void;
}): JSX.Element {
  const ficha = (
    <button
      type="button"
      data-testid="anthill-message-channel"
      onClick={() => onChoose(canal)}
      className="cursor-default rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-secondary-foreground hover:text-foreground"
    >
      #{canal}
    </button>
  );
  return tema !== null ? <Tooltip content={tema}>{ficha}</Tooltip> : ficha;
}

/** Un botón de la franja de canales: la vista elegida lleva `aria-pressed`. */
function CanalButton({
  dato,
  texto,
  pressed,
  archivado = false,
  onChoose,
}: {
  /** Su `data-canal`: «*» es la vista de todo. */
  dato: string;
  texto: string;
  pressed: boolean;
  /** Los archivados van al final de la franja, a media luz. */
  archivado?: boolean;
  onChoose: () => void;
}): JSX.Element {
  const button = (
    <button
      type="button"
      data-testid="anthill-channel"
      data-canal={dato}
      aria-pressed={pressed}
      onClick={onChoose}
      className={`h-7 shrink-0 cursor-default rounded-full px-2.5 text-sm whitespace-nowrap text-secondary-foreground hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground ${
        archivado ? "opacity-50" : ""
      }`}
    >
      {texto}
    </button>
  );
  return archivado ? <Tooltip content="Archivado: se lee, pero no se publica">{button}</Tooltip> : button;
}

/** Una fila del tablero: la primera de su grupo enseña quién habla y a quién. */
function MessageRow({
  post,
  first,
  me,
  names,
  head,
  temas,
  expanded,
  highlighted,
  onMore,
  onSeq,
  onCanal,
}: {
  post: PostTablero;
  first: boolean;
  me: string;
  names: string[];
  head: number;
  /** El tema de cada canal, por nombre, para la ficha del canal. */
  temas: Map<string, string>;
  expanded: boolean;
  highlighted: boolean;
  onMore: (seq: number) => void;
  onSeq: (seq: number) => void;
  /** Elige un canal en la franja. */
  onCanal: (canal: string) => void;
}) {
  const paraMi = me !== "" && post.menciones.includes(me);
  const largo = post.texto.split("\n").length > FOLD_LINES;
  const shown = largo && !expanded ? post.texto.split("\n").slice(0, FOLD_LINES).join("\n") : post.texto;
  const dest = addressedTo(post, names);
  const etiqueta = post.tipo === "encargo" ? "Encargo" : post.tipo === "sistema" ? "Monitor" : null;
  return (
    <article
      data-testid="anthill-message"
      data-seq={post.seq}
      className={`group/msg flex gap-3 rounded-lg border-l-2 py-1 pr-2 pl-3 ${
        paraMi ? "border-primary" : "border-transparent"
      } ${highlighted ? "bg-secondary" : ""}`}
    >
      <div className="min-w-0 flex-1">
        {(first || etiqueta !== null || post.canal !== null) && (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            {first && <span className="font-medium text-foreground">@{post.autor}</span>}
            {etiqueta !== null && <Etiqueta texto={etiqueta} />}
            {post.canal !== null && (
              <CanalFicha canal={post.canal} tema={temas.get(post.canal) ?? null} onChoose={onCanal} />
            )}
            {first && dest.length > 0 && (
              <span className="min-w-0 truncate text-sm text-muted-foreground">
                → {dest.map((name) => `@${name}`).join(" ")}
              </span>
            )}
          </div>
        )}
        <Body text={shown} names={names} head={head} onSeq={onSeq} />
        {largo && !expanded && (
          <Button
            variant="ghost"
            data-testid="anthill-message-more"
            className="mt-1 h-6! px-2! text-sm!"
            onClick={() => onMore(post.seq)}
          >
            Ver más
          </Button>
        )}
      </div>
      <div
        className={`flex shrink-0 items-baseline gap-2 pt-0.5 text-xs text-muted-foreground ${
          first ? "" : "opacity-0 group-focus-within/msg:opacity-100 group-hover/msg:opacity-100"
        }`}
      >
        <span>#{post.seq}</span>
        <time>{horaDe(post.ms)}</time>
      </div>
    </article>
  );
}

/** La línea que separa lo que «yo» aún no ha leído. */
function UnreadDivider() {
  return (
    <div
      data-testid="anthill-unread-divider"
      className="my-2 flex items-center gap-2 text-xs text-muted-foreground"
    >
      <span className="h-px flex-1 bg-border" />
      <span>Nuevo</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** La pestaña Tablero: buscador y filtros arriba, y el feed de mensajes debajo. */
export function AnthillTablero({
  posts,
  miembros,
  canales,
  me,
  leidoHasta,
  cabeza,
  jumpTo,
  onJumped,
}: {
  posts: PostTablero[];
  miembros: Miembro[];
  /** Los canales del hormiguero: la franja solo se pinta si hay alguno. */
  canales: Canal[];
  /** El nombre de «yo» en el hormiguero, o vacío si no es nadie. */
  me: string;
  leidoHasta: number;
  /** El `seq` más alto del tablero: hasta qué punto un #seq lleva a algún mensaje. */
  cabeza: number;
  /** El #seq al que llegar desde el Resumen, o null. */
  jumpTo: number | null;
  /** El mensaje quedó resaltado: el panel suelta el salto. */
  onJumped: () => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [follow, setFollow] = useState(true);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [highlight, setHighlight] = useState<number | null>(null);
  /** El canal elegido en la franja: `null` es «Todo». */
  const [canal, setCanal] = useState<string | null>(null);

  const filterTrigger = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement | null>(null);
  const unhighlight = useRef<ReturnType<typeof setTimeout> | null>(null);

  const names = useMemo(() => miembros.map((miembro) => miembro.nombre), [miembros]);
  const counts = useMemo(() => postCounts(posts), [posts]);
  // El tema de cada canal con tema, para la ficha de los mensajes.
  const temas = useMemo(
    () => new Map(canales.filter((c) => c.tema !== "").map((c) => [c.nombre, c.tema])),
    [canales],
  );
  // Los archivados van al final de la franja, cada grupo en su orden de creación.
  const ordenCanales = useMemo(
    () => [...canales].sort((a, b) => Number(a.archivado) - Number(b.archivado)),
    [canales],
  );
  const filter: Filter = { query, from, to, hidden };
  // El canal filtra antes que los demás.
  const delCanal = useMemo(() => postsOfCanal(posts, canal), [posts, canal]);
  const visibles = useMemo(() => filterPosts(delCanal, filter), [delCanal, query, from, to, hidden]);
  const groups = useMemo(() => groupPosts(visibles), [visibles]);
  const unread = useMemo(() => firstUnread(visibles, leidoHasta, me), [visibles, leidoHasta, me]);
  const filtered = canal !== null || query.trim() !== "" || from !== null || to !== null || hidden.length > 0;

  // «Seguir»: la lista se queda en el último mensaje; subir a mano la suelta.
  useEffect(() => {
    if (follow) viewport.current?.scrollTo({ top: viewport.current.scrollHeight });
  }, [follow, visibles]);

  useEffect(
    () => () => {
      if (unhighlight.current) clearTimeout(unhighlight.current);
    },
    [],
  );

  const onScroll = () => {
    const node = viewport.current;
    if (!node) return;
    setFollow(node.scrollHeight - node.scrollTop - node.clientHeight <= FOLLOW_PX);
  };
  /** Lleva a un mensaje del tablero: lo centra y lo resalta. Dice si estaba montado. */
  const goToSeq = useCallback((seq: number): boolean => {
    const row = viewport.current?.querySelector<HTMLElement>(`[data-seq="${seq}"]`);
    if (!row) return false;
    row.scrollIntoView({ block: "center" });
    setHighlight(seq);
    if (unhighlight.current) clearTimeout(unhighlight.current);
    unhighlight.current = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return true;
  }, []);
  // Un #seq del Resumen: se atiende cuando llega, y otra vez con cada mensaje nuevo si su fila aún
  // no está montada (cargar el tablero tarda un poco). Resaltado, el salto se devuelve al panel.
  useEffect(() => {
    if (jumpTo === null) return;
    if (goToSeq(jumpTo)) onJumped();
  }, [jumpTo, visibles, goToSeq, onJumped]);
  const onMore = useCallback((seq: number) => {
    setExpanded((list) => (list.includes(seq) ? list : [...list, seq]));
  }, []);
  const toggleHidden = (name: string) => {
    setHidden((list) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]));
  };
  const clearFilters = () => {
    setQuery("");
    setFrom(null);
    setTo(null);
    setHidden([]);
    setCanal(null);
  };

  const cualquiera: SelectOption<string>[] = [
    { value: "", label: "Cualquiera" },
    ...miembros.map((miembro) => ({ value: miembro.nombre, label: `@${miembro.nombre}` })),
  ];

  const feed =
    posts.length === 0 ? (
      <div className="p-8 text-center text-sm text-muted-foreground">Todavía no hay mensajes en el tablero</div>
    ) : visibles.length === 0 ? (
      <div className="p-8 text-center text-sm text-muted-foreground">Ningún mensaje con esos filtros</div>
    ) : (
      <div data-testid="anthill-feed" className="flex flex-col gap-2 p-4">
        {groups.map((group) => (
          <Fragment key={group.posts[0].seq}>
            {group.posts.map((post, index) => (
              <Fragment key={post.seq}>
                {post.seq === unread && <UnreadDivider />}
                <MessageRow
                  post={post}
                  first={index === 0}
                  me={me}
                  names={names}
                  head={cabeza}
                  temas={temas}
                  expanded={expanded.includes(post.seq)}
                  highlighted={highlight === post.seq}
                  onMore={onMore}
                  onSeq={goToSeq}
                  onCanal={setCanal}
                />
              </Fragment>
            ))}
          </Fragment>
        ))}
      </div>
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-2">
        <TextInput
          data-testid="anthill-search"
          aria-label="Buscar en el tablero"
          placeholder="Buscar"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="flex-1"
        />
        {filtered && (
          <Button variant="ghost" data-testid="anthill-clear-filters" className="shrink-0" onClick={clearFilters}>
            Quitar filtros
          </Button>
        )}
        <IconButton
          ref={filterTrigger}
          data-testid="anthill-filter-toggle"
          data-filtered={String(filtered)}
          label="Filtros"
          aria-haspopup="dialog"
          aria-expanded={filtersOpen}
          className="relative"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <IconFilter />
          {filtered && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />}
        </IconButton>
      </div>
      {canales.length > 0 && (
        <div
          data-testid="anthill-channels"
          aria-label="Canales"
          className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2"
        >
          <CanalButton dato="*" texto="Todo" pressed={canal === null} onChoose={() => setCanal(null)} />
          <CanalButton dato="main" texto="#main" pressed={canal === "main"} onChoose={() => setCanal("main")} />
          {ordenCanales.map((c) => (
            <CanalButton
              key={c.nombre}
              dato={c.nombre}
              texto={`#${c.nombre}`}
              pressed={canal === c.nombre}
              archivado={c.archivado}
              onChoose={() => setCanal(c.nombre)}
            />
          ))}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ScrollArea className="min-h-0 flex-1" viewportRef={viewport} onScroll={onScroll}>
          {feed}
        </ScrollArea>
        {!follow && visibles.length > 0 && (
          <Button
            variant="ghost"
            data-testid="anthill-jump-latest"
            icon={<IconArrowDown />}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-card shadow-chip"
            onClick={() => setFollow(true)}
          >
            Últimos
          </Button>
        )}
      </div>
      {filtersOpen && (
        <Popover
          label="Filtros del tablero"
          testId="anthill-filters"
          anchorRef={filterTrigger}
          align="end"
          width={280}
          onClose={() => setFiltersOpen(false)}
          className="gap-3 p-3"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-base text-secondary-foreground">De</span>
            <Select
              label="De"
              testId="anthill-filter-from"
              value={from ?? ""}
              options={cualquiera}
              onChange={(value) => setFrom(value === "" ? null : value)}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-base text-secondary-foreground">Para</span>
            <Select
              label="Para"
              testId="anthill-filter-to"
              value={to ?? ""}
              options={cualquiera}
              onChange={(value) => setTo(value === "" ? null : value)}
            />
          </div>
          <label className="flex items-center justify-between gap-3 text-base text-secondary-foreground">
            Seguir
            <Switch data-testid="anthill-follow" checked={follow} onChange={setFollow} />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">Mensajes por miembro</span>
            <div className="flex flex-wrap gap-1.5">
              {miembros.map((miembro) => (
                <button
                  key={miembro.nombre}
                  type="button"
                  data-testid="anthill-member-chip"
                  data-name={miembro.nombre}
                  aria-pressed={!hidden.includes(miembro.nombre)}
                  onClick={() => toggleHidden(miembro.nombre)}
                  className={`inline-flex cursor-default items-center gap-1.5 rounded-md border border-card-border px-2 py-0.5 text-sm aria-pressed:border-transparent aria-pressed:bg-secondary ${
                    miembro.eliminado ? "line-through" : ""
                  }`}
                >
                  @{miembro.nombre}
                  <span className="text-muted-foreground">{counts[miembro.nombre] ?? 0}</span>
                </button>
              ))}
            </div>
          </div>
        </Popover>
      )}
    </div>
  );
}
