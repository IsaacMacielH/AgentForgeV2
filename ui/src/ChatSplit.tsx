// El chat dividido: varias conversaciones a la vez, cada una en su panel. La enfocada es la seleccionada.
import { type ReactNode, useRef } from "react";
import { Sash } from "./ui/Sash";
import { type SplitLeaf, type SplitNode, setSplitRatio } from "./split";

type Common = {
  root: SplitNode;
  /** La conversación enfocada. */
  selected: string | null;
  titleOf: (conversation: string) => string;
  render: (leaf: SplitLeaf) => ReactNode;
  onChange: (root: SplitNode) => void;
  onFocus: (conversation: string) => void;
  onClose: (leaf: SplitLeaf) => void;
};

function Pane({ leaf, selected, titleOf, render, onFocus, onClose }: Common & { leaf: SplitLeaf }) {
  const focused = leaf.conversation === selected;
  // Entrar en un panel, con el ratón o con el teclado, lo enfoca: esa es ahora la conversación activa.
  const focus = () => {
    if (!focused) onFocus(leaf.conversation);
  };
  return (
    <section
      data-testid="chat-pane"
      data-conversation={leaf.conversation}
      data-focused={focused}
      aria-label={`Conversación ${titleOf(leaf.conversation)}`}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      className={`flex h-full min-h-0 min-w-0 flex-col ${focused ? "ring-1 ring-card-border ring-inset" : ""}`}
    >
      <div
        className={`flex h-7 shrink-0 items-center gap-2 border-b border-border px-3 text-sm ${
          focused ? "text-foreground" : "text-secondary-foreground"
        }`}
      >
        <span className="min-w-0 flex-1 truncate" data-testid="pane-title">
          {titleOf(leaf.conversation)}
        </span>
        <button
          type="button"
          data-testid="pane-close"
          aria-label="Quitar de la división"
          title="Quitar de la división"
          onClick={() => onClose(leaf)}
          className="shrink-0 rounded-lg px-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          ×
        </button>
      </div>
      {render(leaf)}
    </section>
  );
}

function Node(props: Common & { node: SplitNode }) {
  const { node, root, onChange } = props;
  const box = useRef<HTMLDivElement>(null);
  if (node.type === "leaf") return <Pane {...props} leaf={node} />;
  const row = node.dir === "row";
  /** El reparto sigue al puntero, medido sobre la caja de las dos divisiones. */
  const dragTo = (event: PointerEvent) => {
    const element = box.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const ratio = row ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
    onChange(setSplitRatio(root, node.id, ratio));
  };
  const child = (branch: SplitNode, share: number) => (
    <div className="min-h-0 min-w-0" style={{ flex: `${share} 1 0` }}>
      <Node {...props} node={branch} />
    </div>
  );
  return (
    <div ref={box} className={`flex h-full min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}>
      {child(node.a, node.ratio)}
      <Sash
        orientation={row ? "vertical" : "horizontal"}
        label="Reparto entre conversaciones"
        testId="chat-resize"
        value={node.ratio * 100}
        min={0}
        max={100}
        valueText={`${Math.round(node.ratio * 100)} %`}
        resting
        onDrag={dragTo}
        onStep={(direction) => onChange(setSplitRatio(root, node.id, node.ratio + direction * 0.05))}
        onReset={() => onChange(setSplitRatio(root, node.id, 0.5))}
      />
      {child(node.b, 1 - node.ratio)}
    </div>
  );
}

export function ChatSplit(props: Omit<Common, "root"> & { root: SplitNode }) {
  return (
    <div className="min-h-0 flex-1" data-testid="chat-split">
      <Node {...props} node={props.root} />
    </div>
  );
}
