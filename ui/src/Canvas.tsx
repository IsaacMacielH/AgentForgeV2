import { type ReactNode, useRef, useState } from "react";
import { IconDiff, IconFile, IconLanguage, IconSplit, IconTerminal } from "./icons";
import { IconButton } from "./ui/IconButton";
import { Sash } from "./ui/Sash";
import { Tabs } from "./ui/Tabs";
import {
  CHAT_ID,
  type Layout,
  type Leaf,
  movePanel,
  type Panel,
  type PanelKind,
  setActive,
  setRatio,
  type Zone,
} from "./layout";

const DRAG_TYPE = "application/x-agentforge-panel";

/** El icono de cada pestaña, el mismo que su botón de la franja de herramientas. */
const KIND_ICON: Record<PanelKind, ReactNode> = {
  chat: undefined,
  terminal: <IconTerminal />,
  diff: <IconDiff />,
  files: <IconFile />,
  browser: <IconLanguage />,
};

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
      // Con el lienzo dividido, cada división es su propia tarjeta insertada (decisión 1 de plan.md).
      className={`relative flex h-full min-h-0 min-w-0 flex-col ${
        root.type === "split" ? "panel-card overflow-hidden rounded-xl bg-background" : ""
      }`}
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
        // La franja de pestañas de la división (inventory.md, 9): 40 px, como la franja de herramientas.
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border pr-1.5 pl-1.5">
          <Tabs
            label="Paneles de esta división"
            className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
            tabTestId="panel-tab"
            closeTestId="panel-close"
            value={leaf.active}
            tabs={leaf.panels.map((panel) => ({
              id: panel.id,
              label: title(panel),
              icon: KIND_ICON[panel.kind],
              closable: panel.id !== CHAT_ID,
              data: { "data-kind": panel.kind, "data-panel": panel.id },
            }))}
            onChange={(id) => onChange(setActive(root, id))}
            onClose={(id) => {
              const panel = leaf.panels.find((candidate) => candidate.id === id);
              if (panel) onClose(panel);
            }}
            onDragStart={(id, event) => event.dataTransfer.setData(DRAG_TYPE, id)}
          />
          {/* Lo mismo que arrastrar, para quien usa el teclado. */}
          <IconButton
            data-testid="panel-split-right"
            label="Mover esta pestaña a una división a la derecha"
            onClick={() => onChange(movePanel(root, leaf.active, leaf.id, "right"))}
          >
            <IconSplit />
          </IconButton>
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
      {zone && <div aria-hidden className={`pointer-events-none absolute z-10 rounded-lg bg-primary/15 ${ZONE_CLASS[zone]}`} />}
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
        className={row ? "w-2!" : "h-2!"}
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
