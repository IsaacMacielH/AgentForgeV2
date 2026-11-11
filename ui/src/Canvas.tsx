import { type ReactNode, useRef, useState } from "react";
import { Sash } from "./ui/Sash";
import {
  CHAT_ID,
  type Layout,
  type Leaf,
  movePanel,
  type Panel,
  setActive,
  setRatio,
  type Zone,
} from "./layout";

const DRAG_TYPE = "application/x-agentforge-panel";

function zoneAt(event: React.DragEvent<HTMLElement>): Zone {
  const box = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width;
  const y = (event.clientY - box.top) / box.height;
  if (x < 0.25) return "left";
  if (x > 0.75) return "right";
  if (y < 0.25) return "top";
  if (y > 0.75) return "bottom";
  return "center";
}

const ZONE_CLASS: Record<Zone, string> = {
  center: "inset-1",
  left: "inset-y-1 left-1 w-[calc(50%-4px)]",
  right: "inset-y-1 right-1 w-[calc(50%-4px)]",
  top: "inset-x-1 top-1 h-[calc(50%-4px)]",
  bottom: "inset-x-1 bottom-1 h-[calc(50%-4px)]",
};

function LeafView({
  leaf,
  root,
  onChange,
  title,
  render,
  onClose,
}: {
  leaf: Leaf;
  root: Layout;
  onChange: (layout: Layout) => void;
  title: (panel: Panel) => string;
  render: (panel: Panel) => ReactNode;
  onClose: (panel: Panel) => void;
}) {
  const [zone, setZone] = useState<Zone | null>(null);
  // Solo con el chat no hacen falta pestañas: es la ventana de siempre.
  const bare = leaf.panels.length === 1 && leaf.panels[0].id === CHAT_ID;
  return (
    <section
      data-testid="leaf"
      data-leaf={leaf.id}
      className="relative flex h-full min-h-0 min-w-0 flex-col"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        setZone(zoneAt(event));
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setZone(null);
      }}
      onDrop={(event) => {
        const panel = event.dataTransfer.getData(DRAG_TYPE);
        const target = zoneAt(event);
        setZone(null);
        if (panel) onChange(movePanel(root, panel, leaf.id, target));
      }}
    >
      {!bare && (
        <div role="tablist" className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-border bg-shell">
          {leaf.panels.map((panel) => (
            <div
              key={panel.id}
              className={`group flex max-w-[220px] items-center gap-1 border-r border-border px-3 text-sm ${
                panel.id === leaf.active ? "bg-background text-foreground" : "text-secondary-foreground hover:bg-secondary"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={panel.id === leaf.active}
                draggable
                data-testid="panel-tab"
                data-kind={panel.kind}
                data-panel={panel.id}
                onDragStart={(event) => event.dataTransfer.setData(DRAG_TYPE, panel.id)}
                onClick={() => onChange(setActive(root, panel.id))}
                className="min-w-0 truncate"
              >
                {title(panel)}
              </button>
              {panel.id !== CHAT_ID && (
                <button
                  type="button"
                  aria-label={`Cerrar ${title(panel)}`}
                  data-testid="panel-close"
                  onClick={() => onClose(panel)}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {/* Lo mismo que arrastrar, para quien usa el teclado. */}
          <button
            type="button"
            aria-label="Mover esta pestaña a una división a la derecha"
            data-testid="panel-split-right"
            onClick={() => onChange(movePanel(root, leaf.active, leaf.id, "right"))}
            className="ml-auto shrink-0 px-2 text-sm text-muted-foreground hover:text-foreground"
          >
            ◫
          </button>
        </div>
      )}
      {/* Los paneles ocultos siguen montados: un chat o una terminal no se pierden al cambiar de pestaña. */}
      {leaf.panels.map((panel) => (
        <div
          key={panel.id}
          data-testid="panel"
          data-kind={panel.kind}
          className={`min-h-0 flex-1 flex-col ${panel.id === leaf.active ? "flex" : "hidden"}`}
        >
          {render(panel)}
        </div>
      ))}
      {zone && <div aria-hidden className={`pointer-events-none absolute rounded-lg bg-primary/15 ${ZONE_CLASS[zone]}`} />}
    </section>
  );
}

function SplitView({
  node,
  root,
  onChange,
  title,
  render,
  onClose,
}: {
  node: Layout;
  root: Layout;
  onChange: (layout: Layout) => void;
  title: (panel: Panel) => string;
  render: (panel: Panel) => ReactNode;
  onClose: (panel: Panel) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  if (node.type === "leaf") {
    return (
      <LeafView leaf={node} root={root} onChange={onChange} title={title} render={render} onClose={onClose} />
    );
  }
  const row = node.dir === "row";
  /** El reparto sigue al puntero, medido sobre la caja de las dos divisiones. */
  const dragTo = (event: PointerEvent) => {
    const element = box.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const ratio = row ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
    onChange(setRatio(root, node.id, ratio));
  };
  const child = (branch: Layout, share: number) => (
    <div className="min-h-0 min-w-0" style={{ flex: `${share} 1 0` }}>
      <SplitView node={branch} root={root} onChange={onChange} title={title} render={render} onClose={onClose} />
    </div>
  );
  return (
    <div ref={box} className={`flex h-full min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}>
      {child(node.a, node.ratio)}
      <Sash
        orientation={row ? "vertical" : "horizontal"}
        label="Reparto entre paneles"
        testId="panel-resize"
        value={node.ratio * 100}
        min={0}
        max={100}
        valueText={`${Math.round(node.ratio * 100)} %`}
        resting
        onDrag={dragTo}
        onStep={(direction) => onChange(setRatio(root, node.id, node.ratio + direction * 0.05))}
        onReset={() => onChange(setRatio(root, node.id, 0.5))}
      />
      {child(node.b, 1 - node.ratio)}
    </div>
  );
}

export function Canvas(props: {
  layout: Layout;
  onChange: (layout: Layout) => void;
  title: (panel: Panel) => string;
  render: (panel: Panel) => ReactNode;
  onClose: (panel: Panel) => void;
}) {
  return (
    <div className="min-h-0 flex-1" data-testid="canvas">
      <SplitView node={props.layout} root={props.layout} {...props} />
    </div>
  );
}
