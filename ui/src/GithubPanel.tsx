import { type JSX, useCallback, useEffect, useState } from "react";
import { insertIntoComposer } from "./composerBus";
import { send } from "./core";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { DetalleGitHub } from "./generated/DetalleGitHub";
import type { ItemGitHub } from "./generated/ItemGitHub";
import { filterItems, issueDraft, stateLabel } from "./github";
import { IconRefresh } from "./icons";
import { IncrementalMarkdown } from "./markdown";
import { Button } from "./ui/Button";
import { TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { ScrollArea } from "./ui/ScrollArea";
import { Segmented } from "./ui/Segmented";
import { useToast } from "./ui/Toast";

export function GithubPanel({ conversation }: { conversation: ConversationInfo }): JSX.Element {
  const toast = useToast();
  const [tab, setTab] = useState<"issues" | "pulls">("issues");
  const [issues, setIssues] = useState<ItemGitHub[]>([]);
  const [pulls, setPulls] = useState<ItemGitHub[]>([]);
  const [repositorio, setRepositorio] = useState<string | null>(null);
  const [filtro, setFiltro] = useState("");
  const [elegido, setElegido] = useState<number | null>(null);
  const [detalle, setDetalle] = useState<DetalleGitHub | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    try {
      const [issuesRes, pullsRes] = await Promise.all([
        send({
          type: "list_github",
          espacio: conversation.conversacion.espacio,
          pulls: false,
        }),
        send({
          type: "list_github",
          espacio: conversation.conversacion.espacio,
          pulls: true,
        }),
      ]);

      let repo: string | null = null;
      let prob: string | null = null;

      if (issuesRes.type === "github_list") {
        setIssues(issuesRes.items);
        if (issuesRes.repositorio) repo = issuesRes.repositorio.nombre;
      } else if (issuesRes.type === "error") {
        prob = issuesRes.message;
      }

      if (pullsRes.type === "github_list") {
        setPulls(pullsRes.items);
        if (!repo && pullsRes.repositorio) repo = pullsRes.repositorio.nombre;
      } else if (pullsRes.type === "error") {
        prob ??= pullsRes.message;
      }

      if (repo) setRepositorio(repo);
      setProblem(prob);
    } finally {
      setLoading(false);
    }
  }, [conversation.conversacion.espacio]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const handleSelect = async (numero: number) => {
    setElegido(numero);
    setLoadingDetail(true);
    try {
      const res = await send({
        type: "read_github",
        espacio: conversation.conversacion.espacio,
        pulls: tab === "pulls",
        numero,
      });
      if (res.type === "github_detail") {
        setDetalle(res.detalle);
      } else if (res.type === "error") {
        setProblem(res.message);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const items = tab === "issues" ? issues : pulls;
  const filtered = filterItems(items, filtro);

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell" data-testid="github-panel">
      {/* Cabecera de 40 px */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span data-testid="github-repo" className="truncate text-sm font-medium text-foreground">
            {repositorio ?? "GitHub"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Segmented<"issues" | "pulls">
            label="Pestañas de GitHub"
            testId="github-tab"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setElegido(null);
              setDetalle(null);
            }}
            options={[
              { value: "issues", label: `Issues (${issues.length})` },
              { value: "pulls", label: `Pull requests (${pulls.length})` },
            ]}
          />
          <IconButton label="Actualizar" disabled={loading} onClick={() => void cargar()}>
            <IconRefresh className={loading ? "animate-spin" : ""} />
          </IconButton>
        </div>
      </header>

      {/* Cuerpo: dos columnas apilables en < 720 px */}
      <div className="grid flex-1 min-h-0 grid-cols-1 min-[720px]:grid-cols-[320px_1fr] overflow-hidden">
        {/* Lista */}
        <div className="flex flex-col min-h-0 border-b min-[720px]:border-b-0 min-[720px]:border-r border-border">
          <div className="p-2 border-b border-border">
            <TextInput
              data-testid="github-filter"
              placeholder="Filtrar por número, título o autor"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
            />
          </div>
          <ScrollArea className="flex-1 min-h-0">
            <div className="p-1.5 space-y-1">
              {filtered.length === 0 ? (
                <p className="p-3 text-center text-sm text-muted-foreground">
                  {tab === "issues" ? "No hay issues abiertos." : "No hay pull requests abiertas."}
                </p>
              ) : (
                filtered.map((item) => {
                  const isSelected = item.numero === elegido;
                  return (
                    <div
                      key={item.numero}
                      role="button"
                      tabIndex={0}
                      data-testid="github-item"
                      data-number={String(item.numero)}
                      aria-selected={isSelected}
                      onClick={() => void handleSelect(item.numero)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void handleSelect(item.numero);
                        }
                      }}
                      className={`group flex cursor-pointer flex-col gap-0.5 rounded-lg p-2 text-left transition-colors ${
                        isSelected
                          ? "bg-secondary text-foreground"
                          : "hover:bg-secondary/60 text-secondary-foreground"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-medium text-sm text-foreground">
                        <span className="shrink-0 font-mono text-muted-foreground">#{item.numero}</span>
                        <span className="truncate">{item.titulo}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
                        <span>{item.autor}</span>
                        <span>·</span>
                        <span>{item.actualizado.slice(0, 10)}</span>
                        {tab === "pulls" && item.borrador && (
                          <>
                            <span>·</span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                              borrador
                            </span>
                          </>
                        )}
                      </div>
                      {tab === "pulls" && item.rama && item.base && (
                        <div className="truncate font-mono text-sm text-muted-foreground">
                          {item.rama} → {item.base}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Vista previa */}
        <div data-testid="github-preview" className="flex flex-col min-h-0 flex-1 overflow-hidden p-4">
          {loadingDetail || (loading && !detalle && !problem) ? (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
              Cargando…
            </div>
          ) : problem && !detalle ? (
            <div role="alert" className="flex flex-1 items-center justify-center p-4 text-center text-sm text-error">
              {problem}
            </div>
          ) : !detalle ? (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
              Elige un issue o una pull request.
            </div>
          ) : (
            <ScrollArea className="flex-1 min-h-0">
              <div className="space-y-4 pr-3">
                <div className="flex flex-wrap items-center gap-2">
                  {tab === "issues" && (
                    <Button
                      variant="primary"
                      data-testid="github-new"
                      onClick={() => {
                        insertIntoComposer({
                          conversation: conversation.conversacion.id,
                          text: issueDraft(repositorio ?? "", detalle),
                        });
                        toast({ title: "El issue está en el compositor." });
                      }}
                    >
                      Nueva conversación con este issue
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(detalle.url);
                      toast({ title: "Enlace copiado al portapapeles." });
                    }}
                  >
                    Copiar el enlace
                  </Button>
                </div>

                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-foreground">{detalle.titulo}</h2>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                    <span>
                      #{detalle.numero} · {detalle.autor} · {stateLabel(detalle.estado)}
                    </span>
                    <span>·</span>
                    <span>
                      {detalle.comentarios === 1 ? "1 comentario" : `${detalle.comentarios} comentarios`}
                    </span>
                  </div>
                  {detalle.rama && detalle.base && (
                    <div className="font-mono text-sm text-muted-foreground">
                      {detalle.rama} → {detalle.base}
                    </div>
                  )}
                </div>

                {detalle.cuerpo.trim() ? (
                  <div
                    className="md text-foreground"
                    // biome-ignore lint: el renderizador de `markdown.ts` escapa todo el HTML del texto.
                    dangerouslySetInnerHTML={{ __html: new IncrementalMarkdown().render(detalle.cuerpo) }}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest("a")) event.preventDefault();
                    }}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">Sin descripción.</p>
                )}
              </div>
            </ScrollArea>
          )}
        </div>
      </div>
    </div>
  );
}
