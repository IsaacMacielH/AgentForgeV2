// La pestaña Grafo del panel de Anthill (AH-13): quién nombra a quién, y una repetición paso a paso de
// cómo se fue hablando el enjambre. Solo pinta: las posiciones, las aristas, las esperas y el resumen
// viven en `anthillGraph.ts`, y el tablero llega con los eventos que el panel ya atiende.
//
// Se llama AnthillGrafo.tsx y no AnthillGraph.tsx, como decía la ficha: en Windows ambos nombres solo
// se diferencian por mayúsculas de anthillGraph.ts y la resolución de módulos no los distingue. Lo
// mismo pasó en AH-11 (AnthillTablero) y AH-12 (AnthillMiembros).
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { addressedTo } from "./anthillBoard";
import { edgeShape, edges, nodes, pillOf, stepDelays, summary } from "./anthillGraph";
import { IconChevron, IconChevronLeft, IconPause, IconPlay, IconSkipPrevious } from "./icons";
import type { EstadoMiembro } from "./generated/EstadoMiembro";
import type { Hormiguero } from "./generated/Hormiguero";
import type { PostTablero } from "./generated/PostTablero";
import { IconButton } from "./ui/IconButton";
import { Segmented, type SegmentedOption } from "./ui/Segmented";
import { Switch } from "./ui/Switch";
import { reducedMotion } from "./ui/leave";

/** Las velocidades de la repetición. */
type Speed = 1 | 2 | 4;

const SPEEDS: SegmentedOption<string>[] = [
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "4", label: "4×" },
];

const PACINGS: SegmentedOption<"even" | "real">[] = [
  { value: "even", label: "Uniforme" },
  { value: "real", label: "Real" },
];

/** El punto de estado de un nodo, como el de una fila de Miembros: lleno trabajando, hueco esperando. */
const DOT_CLASS: Record<EstadoMiembro, string> = {
  trabajando: "fill-success animate-pulse",
  // En cola (AH-26): como detenido, no como quien trabaja.
  en_cola: "fill-muted-foreground opacity-50",
  esperando: "fill-none stroke-muted-foreground",
  detenido: "fill-muted-foreground opacity-50",
  eliminado: "fill-muted-foreground opacity-50",
};

/** Una arista ya medida: su geometría nace de la posición de las dos píldoras. */
function EdgeLine({
  edge,
  from,
  to,
  active,
}: {
  edge: { from: string; to: string; count: number; viaAll: boolean };
  from: { name: string; x: number; y: number };
  to: { name: string; x: number; y: number };
  active: boolean;
}): JSX.Element | null {
  const shape = useMemo(() => edgeShape(from, to), [from, to]);
  if (shape.d === "") return null;
  const label = String(edge.count);
  const w = 10 + label.length * 6;
  return (
    <g className={active ? "text-foreground" : "text-muted-foreground"} data-testid="anthill-graph-edge" data-from={edge.from} data-to={edge.to} data-via-all={String(edge.viaAll)} data-active={String(active)}>
      <path
        d={shape.d}
        fill="none"
        stroke="currentColor"
        strokeWidth={1 + Math.min(edge.count, 6)}
        strokeLinecap="round"
        strokeDasharray={edge.viaAll ? "4 4" : undefined}
      />
      <path d={shape.arrow} fill="currentColor" />
      <rect x={shape.at.x - w / 2} y={shape.at.y - 8} width={w} height={16} rx={8} className="fill-card" />
      <text
        x={shape.at.x}
        y={shape.at.y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={10}
        className="fill-secondary-foreground"
      >
        {label}
      </text>
    </g>
  );
}

/** Un nodo: la píldora con su punto de estado y su nombre; la insignia «@all» si le toca. */
function NodePill({
  node,
  expandAll,
}: {
  node: { name: string; x: number; y: number; state: EstadoMiembro; allCount: number; loose: number };
  expandAll: boolean;
}): JSX.Element {
  const pill = pillOf(node.name);
  const badge = node.allCount > 0 && !expandAll;
  const marca = `@all ${node.allCount}`;
  const bw = 12 + marca.length * 5.5;
  return (
    <g data-testid="anthill-graph-node" data-name={node.name} data-state={node.state} transform={`translate(${node.x}, ${node.y})`}>
      <rect
        x={-pill.w / 2}
        y={-pill.h / 2}
        width={pill.w}
        height={pill.h}
        rx={pill.h / 2}
        strokeWidth={1}
        strokeDasharray={node.loose > 0 ? "2 3" : undefined}
        className="fill-card stroke-card-border"
      />
      <circle cx={-pill.w / 2 + 12} cy={0} r={4} strokeWidth={1.5} className={DOT_CLASS[node.state]} />
      <text x={5} y={0} textAnchor="middle" dominantBaseline="central" fontSize={12} className="fill-foreground">
        {node.name}
      </text>
      {badge && (
        <g transform={`translate(${pill.w / 2 - 2}, ${-pill.h / 2 - 5})`} className="text-secondary-foreground">
          <rect x={-bw} y={-8} width={bw} height={16} rx={8} className="fill-secondary" />
          <text x={-bw / 2} y={0} textAnchor="middle" dominantBaseline="central" fontSize={10}>
            {marca}
          </text>
        </g>
      )}
    </g>
  );
}

/** La pestaña Grafo: la repetición encima, el grafo en medio, el mensaje actual y la leyenda debajo. */
export function AnthillGrafo({ hormiguero, posts }: { hormiguero: Hormiguero; posts: PostTablero[] }): JSX.Element {
  const [live, setLive] = useState(true);
  const [pos, setPos] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [hideInactive, setHideInactive] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [pacing, setPacing] = useState<"even" | "real">("even");
  const [speed, setSpeed] = useState<Speed>(1);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const area = useRef<HTMLDivElement>(null);
  const cabeza = Math.max(hormiguero.cabeza, posts.at(-1)?.seq ?? 0);
  const upTo = live ? cabeza : pos;

  // El grafo ocupa lo que deja la repetición: se mide y se reparten los nodos con ese tamaño.
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      setSize((was) => {
        const next = { w: node.clientWidth, h: node.clientHeight };
        return was.w === next.w && was.h === next.h ? was : next;
      });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Reproducir avanza de uno en uno con las esperas de stepDelays y se para al llegar a la cabeza.
  // Con «Reducir movimiento» no hay esperas: los cambios son instantáneos.
  useEffect(() => {
    if (!playing) return;
    if (pos >= cabeza) {
      setPlaying(false);
      return;
    }
    const delays = stepDelays(posts, pacing, speed);
    const delay = reducedMotion() ? 0 : (delays[pos - 1] ?? 700 / speed);
    const timer = setTimeout(() => setPos(pos + 1), delay);
    return () => clearTimeout(timer);
  }, [playing, pos, cabeza, posts, pacing, speed]);

  const nombres = useMemo(
    () => hormiguero.miembros.filter((miembro) => miembro.papel !== "monitor").map((miembro) => miembro.nombre),
    [hormiguero.miembros],
  );
  const keep = useMemo(
    () => [hormiguero.miembros.find((miembro) => miembro.papel === "coordinador")?.nombre ?? "coordinator"],
    [hormiguero.miembros],
  );

  const lista = useMemo(
    () => nodes(hormiguero.miembros, posts, upTo, hideInactive, keep, size.w, size.h),
    [hormiguero.miembros, posts, upTo, hideInactive, keep, size.w, size.h],
  );
  const aristas = useMemo(() => edges(posts, nombres, upTo, expandAll), [posts, nombres, upTo, expandAll]);
  const actual = useMemo(() => posts.find((post) => post.seq === upTo) ?? null, [posts, upTo]);

  // Solo se pintan las aristas cuyos dos extremos tienen nodo, y la del mensaje actual se resalta.
  const punto = new Map(lista.map((node) => [node.name, node]));
  const activas = new Set<string>();
  if (actual) {
    if (actual.todos && expandAll) {
      for (const node of lista) if (node.name !== actual.autor) activas.add(`${actual.autor} ${node.name} true`);
    } else if (!actual.todos) {
      for (const name of addressedTo(actual, nombres)) activas.add(`${actual.autor} ${name} false`);
    }
  }

  // Navegar a mano sale del modo en vivo y detiene la reproducción; «En vivo» vuelve a seguirla.
  const goTo = (next: number) => {
    setLive(false);
    setPlaying(false);
    setPos(Math.min(Math.max(1, next), Math.max(1, cabeza)));
  };

  const onPlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    setLive(false);
    setPos(live || pos >= cabeza ? 1 : pos);
    setPlaying(true);
  };

  const dest = actual === null ? [] : actual.todos ? ["all"] : addressedTo(actual, nombres);
  const primera = actual === null ? "" : (actual.texto.split("\n")[0] ?? "");
  const vacio = cabeza === 0;
  const label = `${lista.length} ${lista.length === 1 ? "miembro" : "miembros"}, ${aristas.length} ${
    aristas.length === 1 ? "arista" : "aristas"
  }`;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="anthill-grafo">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
        <IconButton label="Al principio" size={24} disabled={vacio} onClick={() => goTo(1)}>
          <IconSkipPrevious />
        </IconButton>
        <IconButton label="Anterior" size={24} disabled={vacio} onClick={() => goTo(upTo - 1)}>
          <IconChevronLeft />
        </IconButton>
        <IconButton
          label={playing ? "Pausa" : "Reproducir"}
          data-testid="anthill-replay-play"
          data-playing={String(playing)}
          size={24}
          disabled={vacio}
          onClick={onPlay}
        >
          {playing ? <IconPause /> : <IconPlay />}
        </IconButton>
        <IconButton label="Siguiente" size={24} disabled={vacio} onClick={() => goTo(upTo + 1)}>
          <IconChevron />
        </IconButton>
        <input
          type="range"
          data-testid="anthill-replay-slider"
          aria-label="Mensaje de la repetición"
          min={1}
          max={Math.max(1, cabeza)}
          step={1}
          value={Math.min(Math.max(1, upTo), Math.max(1, cabeza))}
          disabled={vacio}
          onChange={(event) => {
            setLive(false);
            setPlaying(false);
            setPos(Number(event.target.value));
          }}
          className="mx-2 h-1.5 min-w-0 flex-1 cursor-pointer accent-(--primary) disabled:opacity-50"
        />
        <button
          type="button"
          data-testid="anthill-replay-live"
          aria-pressed={live}
          onClick={() => {
            setLive(true);
            setPlaying(false);
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm whitespace-nowrap text-muted-foreground enabled:hover:bg-secondary aria-pressed:bg-secondary aria-pressed:text-foreground"
        >
          <span aria-hidden className="size-1.5 rounded-full bg-success" />
          En vivo
        </button>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border px-3 py-2 text-sm">
        <span data-testid="anthill-graph-summary" className="text-muted-foreground">
          {summary(posts)}
        </span>
        <label className="flex items-center gap-2 text-secondary-foreground">
          Ocultar inactivos
          <Switch data-testid="anthill-hide-inactive" checked={hideInactive} onChange={setHideInactive} />
        </label>
        <label className="flex items-center gap-2 text-secondary-foreground">
          Desplegar @all
          <Switch data-testid="anthill-expand-all" checked={expandAll} onChange={setExpandAll} />
        </label>
        <Segmented
          label="Ritmo"
          options={PACINGS}
          value={pacing}
          onChange={setPacing}
          testId="anthill-graph-pacing"
        />
        <Segmented
          label="Velocidad"
          options={SPEEDS}
          value={String(speed)}
          onChange={(value) => setSpeed(Number(value) as Speed)}
          testId="anthill-graph-speed"
        />
      </div>
      <div ref={area} className="relative min-h-0 flex-1">
        {size.w > 0 && size.h > 0 && (
          <svg
            data-testid="anthill-graph"
            viewBox={`0 0 ${size.w} ${size.h}`}
            role="img"
            aria-label={`Grafo del enjambre: ${label}`}
            className="block h-full w-full"
          >
            {aristas.map((edge) => {
              const from = punto.get(edge.from);
              const to = punto.get(edge.to);
              if (!from || !to) return null;
              return (
                <EdgeLine
                  key={`${edge.from} ${edge.to} ${edge.viaAll}`}
                  edge={edge}
                  from={from}
                  to={to}
                  active={activas.has(`${edge.from} ${edge.to} ${edge.viaAll}`)}
                />
              );
            })}
            {lista.map((node) => (
              <NodePill key={node.name} node={node} expandAll={expandAll} />
            ))}
          </svg>
        )}
      </div>
      {actual !== null && (
        <p
          data-testid="anthill-graph-message"
          className="flex shrink-0 items-baseline gap-2 border-t border-border px-3 py-2 text-sm"
        >
          <span className="shrink-0 font-medium text-foreground">
            #{actual.seq} @{actual.autor}
          </span>
          {dest.length > 0 && (
            <span className="shrink-0 text-muted-foreground">→ {dest.map((name) => `@${name}`).join(" ")}</span>
          )}
          <span className="min-w-0 flex-1 truncate text-secondary-foreground">{primera}</span>
        </p>
      )}
      <p className="flex shrink-0 flex-wrap gap-x-4 gap-y-0.5 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        <span>→ mención; el grosor es el número de veces</span>
        <span>⇢ por @all</span>
        <span>borde de puntos: publicó sin nombrar a nadie</span>
      </p>
    </div>
  );
}
