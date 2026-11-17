// El panel de Anthill (AH-11): la cabecera del hormiguero y sus pestañas. El panel solo mira: nunca
// publica ni manda nada a los agentes; el tablero se lee con `get_board` y lo demás llega por eventos.
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnthillMiembros } from "./AnthillMiembros";
import { AnthillTablero, horaDe } from "./AnthillTablero";
import { liveCount } from "./anthillMembers";
import { hasGap } from "./anthillBoard";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Hormiguero } from "./generated/Hormiguero";
import type { PostTablero } from "./generated/PostTablero";
import type { Action, Thread } from "./store";
import { Tabs } from "./ui/Tabs";

/** Cuántos mensajes se piden de una vez. */
const PAGE = 200;

/** Dónde se recuerda la pestaña elegida. */
const TAB_KEY = "af.anthill.tab";

type AnthillTab = "tablero" | "miembros" | "grafo";

function parseTab(value: string | null): AnthillTab {
  return value === "miembros" || value === "grafo" ? value : "tablero";
}

/**
 * El panel de Anthill de una conversación: el de su hormiguero si lo tiene, y un aviso de cómo
 * empezar uno si no.
 */
export function AnthillPanel({
  conversation,
  hormigueros,
  tableros,
  threads,
  onOpen,
  dispatch,
}: {
  conversation: ConversationInfo;
  hormigueros: Hormiguero[];
  tableros: Record<string, PostTablero[]>;
  /** Los hilos ya abiertos: los usa la pestaña Miembros para lo que hace ahora un worker en marcha. */
  threads: Record<string, Thread>;
  /** Abre una conversación, como al pulsarla en la barra lateral. */
  onOpen: (conversation: string) => void;
  dispatch: (action: Action) => void;
}): JSX.Element {
  const id = conversation.conversacion.id;
  const [tab, setTab] = useState<AnthillTab>(() => {
    try {
      return parseTab(localStorage.getItem(TAB_KEY));
    } catch {
      return "tablero";
    }
  });
  const repaired = useRef("");

  // Su hormiguero: el que coordina esta conversación, o el que la tiene de worker.
  const hormiguero = useMemo(
    () =>
      hormigueros.find((h) => h.id === id) ??
      hormigueros.find((h) => h.miembros.some((miembro) => miembro.conversacion === id)),
    [hormigueros, id],
  );
  // El nombre de «yo» dentro de él.
  const yo = useMemo(() => {
    if (!hormiguero) return null;
    if (hormiguero.id === id) return "coordinator";
    return hormiguero.miembros.find((miembro) => miembro.conversacion === id)?.nombre ?? null;
  }, [hormiguero, id]);
  const mio = hormiguero?.miembros.find((miembro) => miembro.nombre === yo);

  const hid = hormiguero?.id;
  const posts = hid !== undefined ? (tableros[hid] ?? []) : [];

  /** Lee el tablero desde `since`, y sigue pidiendo mientras lleguen páginas enteras. */
  const load = useCallback(
    async (desde: number) => {
      if (hid === undefined) return;
      let since = desde;
      for (;;) {
        const result = await send({ type: "get_board", hormiguero: hid, since, limit: PAGE });
        if (result.type !== "board") return;
        dispatch({ type: "board_loaded", hormiguero: hid, posts: result.posts });
        if (result.posts.length < PAGE) return;
        since = result.posts.at(-1)?.seq ?? since;
      }
    },
    [hid, dispatch],
  );

  // Al montarse con hormiguero, y cada vez que cambia su id, se lee el tablero entero.
  useEffect(() => {
    void load(0);
  }, [load]);

  // Si un aviso dejó un hueco, se vuelve a pedir desde el último `seq` seguido.
  useEffect(() => {
    if (hid === undefined || !hasGap(posts)) return;
    let expected = 1;
    for (const post of posts) {
      if (post.seq !== expected) break;
      expected += 1;
    }
    const key = `${hid}:${expected - 1}`;
    if (repaired.current === key) return;
    repaired.current = key;
    void load(expected - 1);
  }, [hid, posts, load]);

  const chooseTab = (next: string) => {
    const value = parseTab(next);
    setTab(value);
    try {
      localStorage.setItem(TAB_KEY, value);
    } catch {
      /* sin almacenamiento: vale para esta ventana */
    }
  };

  if (!hormiguero) {
    return (
      <div
        data-testid="anthill-empty-state"
        className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center"
      >
        <p className="font-medium text-foreground">No hay enjambre en esta conversación</p>
        <p className="text-sm text-muted-foreground">Escribe /anthill y la tarea para empezar uno</p>
      </div>
    );
  }

  // La línea de estado cuenta a los miembros vivos que no son el monitor.
  const vivosMiembros = hormiguero.miembros.filter((miembro) => !miembro.eliminado && miembro.papel !== "monitor");
  const trabajando = vivosMiembros.filter((miembro) => miembro.estado === "trabajando").length;
  const esperando = vivosMiembros.filter((miembro) => miembro.estado === "esperando").length;
  const ultimo = posts.at(-1);
  const estado = [
    ...(hormiguero.terminado ? ["Terminado"] : []),
    `${trabajando} trabajando`,
    `${esperando} esperando`,
    ...(ultimo !== undefined ? [`último mensaje ${horaDe(ultimo.ms)}`] : []),
  ].join(" · ");

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="anthill-panel">
      <header
        data-testid="anthill-header"
        className="flex shrink-0 flex-col gap-1 border-b border-border px-4 pt-3 pb-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="axes-ui min-w-0 truncate font-medium text-foreground">
            {hormiguero.titulo !== "" ? hormiguero.titulo : "Anthill"}
          </h3>
          {!hormiguero.terminado && (
            <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-success" />
              En vivo
            </span>
          )}
        </div>
        <p className="truncate text-sm text-muted-foreground">{estado}</p>
      </header>
      <div className="flex h-10 shrink-0 items-center border-b border-border px-2">
        <Tabs
          label="Anthill"
          testId="anthill-tabs"
          value={tab}
          onChange={chooseTab}
          tabs={[
            { id: "tablero", label: `Tablero ${posts.length}` },
            { id: "miembros", label: `Miembros ${liveCount(hormiguero)}` },
            { id: "grafo", label: "Grafo" },
          ]}
        />
      </div>
      {tab === "tablero" ? (
        <AnthillTablero
          posts={posts}
          miembros={hormiguero.miembros}
          me={yo ?? ""}
          leidoHasta={mio?.leido_hasta ?? 0}
          cabeza={Math.max(hormiguero.cabeza, ultimo?.seq ?? 0)}
        />
      ) : tab === "miembros" ? (
        <AnthillMiembros hormiguero={hormiguero} posts={posts} threads={threads} onOpen={onOpen} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
          Próximamente
        </div>
      )}
    </div>
  );
}
