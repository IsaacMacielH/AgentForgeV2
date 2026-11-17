// El diseño de paneles de un espacio: un árbol de divisiones con pestañas. Sin React.

export type PanelKind = "chat" | "terminal" | "diff" | "files" | "browser" | "knowledge" | "git" | "walkthrough" | "github" | "anthill";

/** Un navegador recuerda su última dirección en `url`. */
export type Panel = { id: string; kind: PanelKind; terminal?: string; url?: string };

export type Leaf = { type: "leaf"; id: string; panels: Panel[]; active: string };

export type Split = {
  type: "split";
  id: string;
  dir: "row" | "col";
  /** Lo que ocupa el primero, de 0 a 1. */
  ratio: number;
  a: Layout;
  b: Layout;
};

export type Layout = Leaf | Split;

export type Zone = "center" | "left" | "right" | "top" | "bottom";

const MIN_RATIO = 0.25;
const MAX_RATIO = 0.75;
export const CHAT_ID = "chat";

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}

export function defaultLayout(): Layout {
  return {
    type: "leaf",
    id: "principal",
    panels: [{ id: CHAT_ID, kind: "chat" }],
    active: CHAT_ID,
  };
}

function leaves(node: Layout): Leaf[] {
  return node.type === "leaf" ? [node] : [...leaves(node.a), ...leaves(node.b)];
}

export function allPanels(node: Layout): Panel[] {
  return leaves(node).flatMap((leaf) => leaf.panels);
}

export function firstLeafWithout(node: Layout, panelId: string): Leaf | undefined {
  return leaves(node).find((leaf) => !leaf.panels.some((panel) => panel.id === panelId));
}

function mapLeaves(node: Layout, change: (leaf: Leaf) => Layout | null): Layout | null {
  if (node.type === "leaf") return change(node);
  const a = mapLeaves(node.a, change);
  const b = mapLeaves(node.b, change);
  if (!a) return b;
  if (!b) return a;
  return { ...node, a, b };
}

/** Quita un panel. Lo que queda vacío desaparece. El chat no se quita. */
function without(node: Layout, panelId: string): Layout | null {
  return mapLeaves(node, (leaf) => {
    const panels = leaf.panels.filter((panel) => panel.id !== panelId);
    if (panels.length === leaf.panels.length) return leaf;
    if (panels.length === 0) return null;
    return { ...leaf, panels, active: leaf.active === panelId ? panels[0].id : leaf.active };
  });
}

export function closePanel(node: Layout, panelId: string): Layout {
  if (panelId === CHAT_ID) return node;
  return without(node, panelId) ?? defaultLayout();
}

/** Cambia un panel. */
export function updatePanel(node: Layout, panelId: string, patch: Partial<Panel>): Layout {
  return (
    mapLeaves(node, (leaf) =>
      leaf.panels.some((panel) => panel.id === panelId)
        ? {
            ...leaf,
            panels: leaf.panels.map((panel) => (panel.id === panelId ? { ...panel, ...patch } : panel)),
          }
        : leaf,
    ) ?? node
  );
}

export function setActive(node: Layout, panelId: string): Layout {
  return (
    mapLeaves(node, (leaf) =>
      leaf.panels.some((panel) => panel.id === panelId) ? { ...leaf, active: panelId } : leaf,
    ) ?? node
  );
}

export function setRatio(node: Layout, splitId: string, ratio: number): Layout {
  if (node.type === "leaf") return node;
  const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
  if (node.id === splitId) return { ...node, ratio: clamped };
  return { ...node, a: setRatio(node.a, splitId, ratio), b: setRatio(node.b, splitId, ratio) };
}

/** Pone un panel en una hoja: en el centro se apila, en un borde divide. */
export function placePanel(node: Layout, panel: Panel, leafId: string, zone: Zone): Layout {
  return (
    mapLeaves(node, (leaf) => {
      if (leaf.id !== leafId) return leaf;
      if (zone === "center") {
        return { ...leaf, panels: [...leaf.panels, panel], active: panel.id };
      }
      const fresh: Leaf = { type: "leaf", id: newId("hoja"), panels: [panel], active: panel.id };
      const first = zone === "left" || zone === "top";
      return {
        type: "split",
        id: newId("division"),
        dir: zone === "left" || zone === "right" ? "row" : "col",
        ratio: 0.5,
        a: first ? fresh : leaf,
        b: first ? leaf : fresh,
      };
    }) ?? node
  );
}

export function movePanel(node: Layout, panelId: string, leafId: string, zone: Zone): Layout {
  const panel = allPanels(node).find((candidate) => candidate.id === panelId);
  if (!panel) return node;
  const target = leaves(node).find((leaf) => leaf.id === leafId);
  if (!target) return node;
  // Apilarlo donde ya está, o dividir una hoja que solo tiene ese panel, no cambia nada.
  const inTarget = target.panels.some((candidate) => candidate.id === panelId);
  if (inTarget && (zone === "center" || target.panels.length === 1)) return node;
  const rest = without(node, panelId);
  if (!rest) return node;
  // La hoja de destino no desaparece: o no era la suya, o le quedan otros paneles.
  return placePanel(rest, panel, leafId, zone);
}

/** Abre un panel junto al chat: en otra hoja si ya la hay, y si no, dividiendo a la derecha. */
export function openBeside(node: Layout, panel: Panel): Layout {
  const other = firstLeafWithout(node, CHAT_ID);
  if (other) return placePanel(node, panel, other.id, "center");
  const chat = leaves(node)[0];
  return placePanel(node, panel, chat.id, "right");
}

function isPanel(value: unknown): value is Panel {
  if (typeof value !== "object" || value === null) return false;
  const panel = value as Record<string, unknown>;
  return (
    typeof panel.id === "string" &&
    (panel.kind === "chat" ||
      panel.kind === "terminal" ||
      panel.kind === "diff" ||
      panel.kind === "files" ||
      panel.kind === "browser" ||
      panel.kind === "knowledge" ||
      panel.kind === "git") &&
    (panel.terminal === undefined || typeof panel.terminal === "string") &&
    (panel.url === undefined || typeof panel.url === "string")
  );
}

function validate(value: unknown): Layout | null {
  if (typeof value !== "object" || value === null) return null;
  const node = value as Record<string, unknown>;
  if (typeof node.id !== "string") return null;
  if (node.type === "leaf") {
    if (!Array.isArray(node.panels) || !node.panels.every(isPanel) || node.panels.length === 0) {
      return null;
    }
    const panels = node.panels as Panel[];
    const active = panels.some((panel) => panel.id === node.active)
      ? (node.active as string)
      : panels[0].id;
    return { type: "leaf", id: node.id, panels, active };
  }
  if (node.type === "split") {
    const a = validate(node.a);
    const b = validate(node.b);
    if (!a || !b) return a ?? b;
    const ratio = typeof node.ratio === "number" ? node.ratio : 0.5;
    return {
      type: "split",
      id: node.id,
      dir: node.dir === "col" ? "col" : "row",
      ratio: Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio)),
      a,
      b,
    };
  }
  return null;
}

/** Lee un diseño guardado. Lo que no se entiende no rompe la ventana: vuelve al predeterminado. */
export function parseLayout(text: string | null | undefined): Layout {
  if (!text) return defaultLayout();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return defaultLayout();
  }
  const layout = validate(value);
  if (!layout) return defaultLayout();
  // El chat siempre está, y una sola vez.
  const chats = allPanels(layout).filter((panel) => panel.kind === "chat");
  if (chats.length !== 1 || chats[0].id !== CHAT_ID) return defaultLayout();
  const ids = allPanels(layout).map((panel) => panel.id);
  if (new Set(ids).size !== ids.length) return defaultLayout();
  return layout;
}
