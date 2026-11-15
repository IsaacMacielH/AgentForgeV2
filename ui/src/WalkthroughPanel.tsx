import { type JSX, useCallback, useEffect, useMemo, useState } from "react";
import { send } from "./core";
import { DiffFileView } from "./DiffFileView";
import { parseUnifiedDiff } from "./diff";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Recorrido } from "./generated/Recorrido";
import { IconRefresh } from "./icons";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { ScrollArea } from "./ui/ScrollArea";
import { RootSelect, useRoot } from "./ViewerPanels";
import { sliceFile } from "./walkthrough";

/** Cabecera de 40 px, como la de DiffPanel. */
const header = "flex h-10 shrink-0 items-center gap-2 border-b border-border px-1.5";

export function WalkthroughPanel({ conversation }: { conversation: ConversationInfo }): JSX.Element {
  const [root, setRoot] = useState<string | null>(null);
  const [chosen, choose] = useRoot(conversation);
  const [walkthrough, setWalkthrough] = useState<Recorrido | null>(null);
  const [diff, setDiff] = useState("");
  const [cortado, setCortado] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const id = conversation.conversacion.id;
  const turn = conversation.turn.state;
  const updated = conversation.updated_at_ms;

  const files = useMemo(() => parseUnifiedDiff(diff), [diff]);

  const load = useCallback(async () => {
    setRoot(chosen);
    try {
      const [wRes, dRes] = await Promise.all([
        send({ type: "get_walkthrough", conversation: id, root: chosen }),
        send({ type: "get_diff", conversation: id, root: chosen }),
      ]);

      if (wRes.type === "walkthrough") {
        setWalkthrough(wRes.recorrido);
        setProblem(null);
      } else if (wRes.type === "error") {
        setProblem(wRes.message);
      }

      if (dRes.type === "diff") {
        setDiff(dRes.texto);
        setCortado(dRes.recortado);
      } else if (dRes.type === "error" && wRes.type !== "error") {
        setProblem(dRes.message);
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }, [id, chosen]);

  // biome-ignore lint: `updated` y `turn` son justo lo que debe volver a pedirlo.
  useEffect(() => {
    if (turn !== "running") void load();
  }, [load, turn, updated]);

  const generate = async () => {
    setBusy(true);
    try {
      const res = await send({ type: "generate_walkthrough", conversation: id, root: chosen });
      if (res.type === "walkthrough") {
        setWalkthrough(res.recorrido);
        setProblem(null);
      } else if (res.type === "error") {
        setProblem(res.message);
      }
      const dRes = await send({ type: "get_diff", conversation: id, root: chosen });
      if (dRes.type === "diff") {
        setDiff(dRes.texto);
        setCortado(dRes.recortado);
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="walkthrough-panel" data-root={root ?? ""}>
      <header className={header}>
        <RootSelect conversation={conversation} root={chosen} onChange={choose} />
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="secondary"
            data-testid="walkthrough-generate"
            disabled={busy || turn === "running"}
            onClick={() => void generate()}
          >
            {walkthrough ? "Regenerar" : "Generar"}
          </Button>
          <IconButton
            label="Actualizar"
            disabled={busy}
            onClick={() => void load()}
          >
            <IconRefresh />
          </IconButton>
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-6 p-4">
          {busy ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              <span className="shimmer">Generando el recorrido…</span>
            </div>
          ) : problem ? (
            <div className="rounded-lg border border-border bg-card p-4 text-sm text-error">
              {problem}
            </div>
          ) : !walkthrough ? (
            <div data-testid="walkthrough-empty" className="p-8 text-center text-sm text-muted-foreground">
              <p className="font-medium text-foreground">Todavía no hay un recorrido.</p>
              <p className="mt-1">Lo genera un modelo auxiliar y gasta su cuota.</p>
            </div>
          ) : (
            <>
              {walkthrough.desactualizado && (
                <div
                  data-testid="walkthrough-stale"
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 text-sm"
                >
                  <span className="text-secondary-foreground">Los cambios han cambiado desde que se generó.</span>
                  <Button variant="secondary" disabled={busy} onClick={() => void generate()}>
                    Regenerar
                  </Button>
                </div>
              )}

              <div className="space-y-6">
                {walkthrough.paradas.map((parada, index) => (
                  <article
                    key={index}
                    data-testid="walkthrough-stop"
                    className="space-y-3 rounded-lg border border-border bg-card p-4"
                  >
                    <header className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{index + 1}</span>
                      <span
                        data-tag={parada.etiqueta}
                        className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                          parada.etiqueta === "clave"
                            ? "bg-secondary text-secondary-foreground"
                            : "bg-elevated text-muted-foreground"
                        }`}
                      >
                        {parada.etiqueta === "clave" ? "Clave" : "Contexto"}
                      </span>
                      <h3 className="font-medium text-foreground">{parada.titulo}</h3>
                    </header>
                    <p className="text-sm text-secondary-foreground whitespace-pre-wrap">{parada.explicacion}</p>
                    {parada.fragmentos.length > 0 && (
                      <div className="space-y-3 pt-2">
                        {parada.fragmentos.map((fragment, fIndex) => {
                          const file = files.find((candidate) => candidate.path === fragment.ruta);
                          return (
                            <div
                              key={`${fragment.ruta}:${fragment.desde}-${fragment.hasta}-${fIndex}`}
                              data-testid="walkthrough-fragment"
                              className="space-y-1.5"
                            >
                              <div className="font-mono text-sm text-muted-foreground">
                                {fragment.ruta}:{fragment.desde}-{fragment.hasta}
                              </div>
                              {!file || cortado ? (
                                <p className="text-sm text-muted-foreground">
                                  El diff es demasiado grande para pintarlo.
                                </p>
                              ) : (
                                <DiffFileView
                                  file={sliceFile(file, fragment.desde, fragment.hasta)}
                                  commentable={false}
                                  conversation={id}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                ))}
              </div>

              {walkthrough.sin_cubrir.length > 0 && (
                <div data-testid="walkthrough-uncovered" className="space-y-2 rounded-lg border border-border bg-card p-4">
                  <h4 className="text-xs font-medium text-muted-foreground">Sin cubrir</h4>
                  <ul className="space-y-1 font-mono text-sm text-secondary-foreground">
                    {walkthrough.sin_cubrir.map((path) => (
                      <li key={path}>{path}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
