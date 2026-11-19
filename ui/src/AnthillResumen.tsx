// La pestaña Resumen del panel de Anthill (AH-20): la vista validada que mantiene el narrador. Solo
// pinta: la lógica vive en `anthillView.ts` y las referencias llevan al Tablero y a los hilos.
//
// La lógica pura se llama `anthillView.ts` y no `anthillResumen.ts`, como pedía la ficha: en Windows
// ese nombre y este componente solo se diferencian por la `A`, y la resolución de módulos no los
// distingue. Lo mismo pasó en AH-11 (AnthillTablero frente a anthillBoard).
import { type JSX, useMemo } from "react";
import { estadoLabel, gravedadLabel, isStale, statusLine, tipoLabel, tramosOf } from "./anthillView";
import { IncrementalMarkdown } from "./markdown";
import type { Hormiguero } from "./generated/Hormiguero";
import type { RefVista } from "./generated/RefVista";
import { ScrollArea } from "./ui/ScrollArea";
import { Tooltip } from "./ui/Tooltip";

/** El aspecto de los chips: el estado de un hilo, el tipo y la gravedad de una atención. */
const CHIP = "rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-secondary-foreground";

/** El aspecto de una referencia: una píldora pequeña, más tenue que el texto que la rodea. */
const REF = "rounded-sm bg-secondary px-1.5 py-0.5 text-xs font-medium text-foreground";

/** El título de una sección: «Atención», «Hilos», «Hitos», «Riesgos». */
function SectionTitle({ children }: { children: string }): JSX.Element {
  return <h4 className="text-xs font-medium tracking-wider text-muted-foreground">{children}</h4>;
}

/**
 * Una referencia de la vista: un `#seq` lleva a su mensaje del Tablero y un miembro a su conversación.
 * Las que van sin verificar se pintan atenuadas y no llevan a ningún sitio; un miembro sin
 * conversación (el monitor, o un eliminado) tampoco: no se pinta como enlace.
 */
function Ref({
  ref,
  hormiguero,
  onSeq,
  onOpen,
}: {
  ref: RefVista;
  hormiguero: Hormiguero;
  onSeq: (seq: number) => void;
  onOpen: (conversation: string) => void;
}): JSX.Element {
  if ("seq" in ref) {
    const texto = `#${ref.seq}`;
    if (ref.sin_verificar) {
      return (
        <Tooltip content="Sin verificar: no está en el tablero">
          <span className={`${REF} opacity-50`}>{texto}</span>
        </Tooltip>
      );
    }
    return (
      <button
        type="button"
        data-testid="anthill-resumen-ref"
        aria-label={`Ir al mensaje ${ref.seq}`}
        onClick={() => onSeq(ref.seq)}
        className={`${REF} cursor-default enabled:hover:text-primary`}
      >
        {texto}
      </button>
    );
  }
  const texto = `@${ref.miembro}`;
  if (ref.sin_verificar) {
    return (
      <Tooltip content="Sin verificar: no está en el tablero">
        <span className={`${REF} opacity-50`}>{texto}</span>
      </Tooltip>
    );
  }
  const miembro = hormiguero.miembros.find((candidato) => candidato.nombre === ref.miembro);
  if (miembro === undefined || miembro.eliminado || miembro.conversacion === null) {
    // No lleva a ningún sitio: una píldora quieta, sin el aspecto de enlace.
    return <span className={`${REF} opacity-50`}>{texto}</span>;
  }
  const conversacion = miembro.conversacion;
  return (
    <button
      type="button"
      data-testid="anthill-resumen-ref"
      aria-label={`Abrir la conversación de ${texto}`}
      onClick={() => onOpen(conversacion)}
      className={`${REF} cursor-default enabled:hover:text-primary`}
    >
      {texto}
    </button>
  );
}

/** Las referencias de un elemento, en una fila; sin ninguna, nada. */
function Refs({
  refs,
  hormiguero,
  onSeq,
  onOpen,
}: {
  refs: RefVista[];
  hormiguero: Hormiguero;
  onSeq: (seq: number) => void;
  onOpen: (conversation: string) => void;
}): JSX.Element | null {
  if (refs.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {refs.map((ref, index) => (
        <Ref key={index} ref={ref} hormiguero={hormiguero} onSeq={onSeq} onOpen={onOpen} />
      ))}
    </span>
  );
}

/**
 * La pestaña Resumen: la línea de estado del narrador, el objetivo, su resumen y lo que pide
 * atención. Solo pinta la vista validada; la pestaña existe cuando el hormiguero la tiene.
 */
export function AnthillResumen({
  hormiguero,
  cabeza,
  onSeq,
  onOpen,
}: {
  hormiguero: Hormiguero;
  /** El `seq` más alto del tablero: con la ventaja de la vista dice si el resumen va atrasado. */
  cabeza: number;
  /** Lleva a un mensaje del Tablero: el panel cambia de pestaña y lo resalta. */
  onSeq: (seq: number) => void;
  /** Abre la conversación de un miembro, como al pulsarla en la barra lateral. */
  onOpen: (conversation: string) => void;
}): JSX.Element {
  const vista = hormiguero.vista;
  // El gancho va antes del retorno, aunque la pestaña solo se monte con vista: los ganchos no se
  // llaman a condición.
  const html = useMemo(
    () => new IncrementalMarkdown().render(vista === null ? "" : vista.resumen),
    [vista === null ? null : vista.resumen],
  );
  if (vista === null) return <></>;
  const ahora = Date.now();
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="anthill-resumen">
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-5 p-4">
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span data-testid="anthill-resumen-status">{statusLine(vista, ahora)}</span>
            {isStale(vista, cabeza) && (
              <span
                data-testid="anthill-resumen-stale"
                className="rounded-sm border border-warning-border px-1.5 py-0.5 text-xs font-medium text-warning"
              >
                Desactualizado
              </span>
            )}
          </p>
          <div className="flex flex-col gap-0.5">
            <h4 className="axes-ui text-lg font-semibold text-foreground">{vista.objetivo.titulo}</h4>
            <p className="text-sm text-secondary-foreground">{vista.objetivo.linea}</p>
          </div>
          <div
            className="md"
            // biome-ignore lint: el renderizador de `markdown.ts` escapa todo el HTML del narrador.
            dangerouslySetInnerHTML={{ __html: html }}
          />
          {vista.atencion.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Atención">
              <SectionTitle>Atención</SectionTitle>
              {vista.atencion.map((atencion) => (
                <article key={atencion.id} data-testid="anthill-resumen-attention" className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className={CHIP}>{tipoLabel(atencion.tipo)}</span>
                    <span className={`${CHIP} ${atencion.gravedad === "alta" ? "text-error!" : ""}`}>
                      {gravedadLabel(atencion.gravedad)}
                    </span>
                    <span className="font-medium text-foreground">{atencion.titulo}</span>
                  </span>
                  <span className="text-sm text-secondary-foreground">{atencion.por_que}</span>
                  <Refs refs={atencion.refs} hormiguero={hormiguero} onSeq={onSeq} onOpen={onOpen} />
                </article>
              ))}
            </section>
          )}
          {vista.hilos.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Hilos">
              <SectionTitle>Hilos</SectionTitle>
              {vista.hilos.map((hilo) => (
                <article key={hilo.id} data-testid="anthill-resumen-hilo" className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="font-medium text-foreground">{hilo.titulo}</span>
                    <span className={CHIP}>{estadoLabel(hilo.estado)}</span>
                  </span>
                  <span className="text-sm text-secondary-foreground">{hilo.objetivo}</span>
                  <span className="text-sm text-muted-foreground">{hilo.ahora}</span>
                  {tramosOf(vista, hilo).map((tramo) => (
                    <div key={tramo.id} data-testid="anthill-resumen-tramo" className="mt-1 ml-3 flex flex-col gap-1">
                      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-medium text-foreground">{tramo.titulo}</span>
                        <span className={CHIP}>{estadoLabel(tramo.estado)}</span>
                        {tramo.responsables.length > 0 && (
                          <span className="text-sm text-muted-foreground">
                            {tramo.responsables.map((nombre) => `@${nombre}`).join(" ")}
                          </span>
                        )}
                      </span>
                      {tramo.nota !== "" && <span className="text-sm text-secondary-foreground">{tramo.nota}</span>}
                      <Refs refs={tramo.refs} hormiguero={hormiguero} onSeq={onSeq} onOpen={onOpen} />
                    </div>
                  ))}
                </article>
              ))}
            </section>
          )}
          {vista.hitos.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Hitos">
              <SectionTitle>Hitos</SectionTitle>
              {vista.hitos.map((hito) => (
                <div key={hito.id} className="flex flex-col gap-1">
                  <span className="text-sm text-foreground">{hito.texto}</span>
                  <Refs refs={hito.refs} hormiguero={hormiguero} onSeq={onSeq} onOpen={onOpen} />
                </div>
              ))}
            </section>
          )}
          {vista.riesgos.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Riesgos">
              <SectionTitle>Riesgos</SectionTitle>
              {vista.riesgos.map((riesgo) => (
                <div key={riesgo.id} className="flex flex-col gap-1">
                  <span className="text-sm text-foreground">{riesgo.texto}</span>
                  <Refs refs={riesgo.refs} hormiguero={hormiguero} onSeq={onSeq} onOpen={onOpen} />
                </div>
              ))}
            </section>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
