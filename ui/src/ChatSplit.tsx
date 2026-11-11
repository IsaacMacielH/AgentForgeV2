// El chat dividido: varias conversaciones a la vez, cada una en su panel. La enfocada es la seleccionada.
import { type ReactNode, useRef } from "react";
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
  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = box.current;
    if (!element) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      const ratio = row ? (next.clientX - rect.left) / rect.width : (next.clientY - rect.top) / rect.height;
      onChange(setSplitRatio(root, node.id, ratio));
    };
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
  };
  const child = (branch: SplitNode, share: number) => (
    <div className="min-h-0 min-w-0" style={{ flex: `${share} 1 0` }}>
      <Node {...props} node={branch} />
    </div>
  );
  return (
    <div ref={box} className={`flex h-full min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}>
      {child(node.a, node.ratio)}
      {/* biome-ignore lint: separador redimensionable; con teclado, las flechas. */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={row ? "vertical" : "horizontal"}
        aria-valuenow={Math.round(node.ratio * 100)}
        data-testid="chat-resize"
        onPointerDown={startDrag}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -0.05, ArrowUp: -0.05, ArrowRight: 0.05, ArrowDown: 0.05 }[event.key];
          if (step) onChange(setSplitRatio(root, node.id, node.ratio + step));
        }}
        className={`shrink-0 bg-border hover:bg-sash-line focus-visible:bg-primary ${
          row ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"
        }`}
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
