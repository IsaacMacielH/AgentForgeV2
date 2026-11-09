// La división del chat: varias conversaciones a la vez, en un árbol de paneles. Sin React.
// Es de la ventana, no de un proyecto: cada panel puede ser de un proyecto distinto.

export type SplitLeaf = { type: "leaf"; id: string; conversation: string };

export type SplitBranch = {
  type: "split";
  id: string;
  dir: "row" | "col";
  /** Lo que ocupa el primero, de 0 a 1. */
  ratio: number;
  a: SplitNode;
  b: SplitNode;
};

export type SplitNode = SplitLeaf | SplitBranch;

/** A la derecha se divide en columnas; hacia abajo, en filas. */
export type SplitDirection = "right" | "down";

const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;
const KEY = "af.chat.division";

export function leavesOf(node: SplitNode): SplitLeaf[] {
  return node.type === "leaf" ? [node] : [...leavesOf(node.a), ...leavesOf(node.b)];
}

export function leafShowing(node: SplitNode | null, conversation: string): SplitLeaf | undefined {
  return node ? leavesOf(node).find((leaf) => leaf.conversation === conversation) : undefined;
}

function mapLeaf(node: SplitNode, id: string, change: (leaf: SplitLeaf) => SplitNode): SplitNode {
  if (node.type === "leaf") return node.id === id ? change(node) : node;
  return { ...node, a: mapLeaf(node.a, id, change), b: mapLeaf(node.b, id, change) };
}

/**
 * «Dividir» una conversación. Sin división, parte la ventana entre la que ves y la elegida; con ella, parte
 * el panel enfocado. Si ya se ve en otro panel, no se repite: se enfoca ese. Devuelve el panel enfocado.
 */
export function openSplit(
  root: SplitNode | null,
  current: string,
  conversation: string,
  direction: SplitDirection,
  focused: string | null,
  ids: () => string,
): { root: SplitNode; focus: string } {
  const shown = leafShowing(root, conversation);
  if (root && shown) return { root, focus: shown.id };
  const added: SplitLeaf = { type: "leaf", id: ids(), conversation };
  const dir = direction === "right" ? "row" : "col";
  if (!root) {
    const first: SplitLeaf = { type: "leaf", id: ids(), conversation: current };
    return { root: { type: "split", id: ids(), dir, ratio: 0.5, a: first, b: added }, focus: added.id };
  }
  const target = focused && leavesOf(root).some((leaf) => leaf.id === focused) ? focused : leavesOf(root)[0].id;
  const next = mapLeaf(root, target, (leaf) => ({ type: "split", id: ids(), dir, ratio: 0.5, a: leaf, b: added }));
  return { root: next, focus: added.id };
}

/** Pone otra conversación en un panel (elegir en la barra lateral con la división abierta). */
export function showIn(root: SplitNode, leafId: string, conversation: string): { root: SplitNode; focus: string } {
  const shown = leafShowing(root, conversation);
  if (shown) return { root, focus: shown.id };
  return { root: mapLeaf(root, leafId, (leaf) => ({ ...leaf, conversation })), focus: leafId };
}

/** Quita un panel y el espacio se lo queda su vecino. Con un solo panel ya no hay división: devuelve `null`. */
export function closeLeaf(root: SplitNode, leafId: string): SplitNode | null {
  const without = (node: SplitNode): SplitNode | null => {
    if (node.type === "leaf") return node.id === leafId ? null : node;
    const a = without(node.a);
    const b = without(node.b);
    if (a && b) return { ...node, a, b };
    return a ?? b;
  };
  const rest = without(root);
  return rest && rest.type === "split" ? rest : null;
}

/** Quita los paneles de conversaciones que ya no existen. Con menos de dos paneles, ya no hay división. */
export function pruneConversations(root: SplitNode, exists: (conversation: string) => boolean): SplitNode | null {
  const keep = (node: SplitNode): SplitNode | null => {
    if (node.type === "leaf") return exists(node.conversation) ? node : null;
    const a = keep(node.a);
    const b = keep(node.b);
    if (a && b) return { ...node, a, b };
    return a ?? b;
  };
  const rest = keep(root);
  return rest && rest.type === "split" ? rest : null;
}

export function setSplitRatio(node: SplitNode, branchId: string, ratio: number): SplitNode {
  if (node.type === "leaf") return node;
  const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
  if (node.id === branchId) return { ...node, ratio: clamped };
  return { ...node, a: setSplitRatio(node.a, branchId, ratio), b: setSplitRatio(node.b, branchId, ratio) };
}

function valid(node: unknown, ids: Set<string>): node is SplitNode {
  if (typeof node !== "object" || node === null) return false;
  const candidate = node as Record<string, unknown>;
  if (typeof candidate.id !== "string" || ids.has(candidate.id)) return false;
  ids.add(candidate.id);
  if (candidate.type === "leaf") return typeof candidate.conversation === "string";
  return (
    candidate.type === "split" &&
    (candidate.dir === "row" || candidate.dir === "col") &&
    typeof candidate.ratio === "number" &&
    valid(candidate.a, ids) &&
    valid(candidate.b, ids)
  );
}

/** Lo guardado, si sigue siendo una división: un árbol válido con dos paneles o más. */
export function parseSplit(text: string | null): SplitNode | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return valid(parsed, new Set()) && parsed.type === "split" ? parsed : null;
  } catch {
    return null;
  }
}

export function loadSplit(): SplitNode | null {
  try {
    return parseSplit(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function saveSplit(root: SplitNode | null): void {
  try {
    if (root) localStorage.setItem(KEY, JSON.stringify(root));
    else localStorage.removeItem(KEY);
  } catch {
    /* sin almacenamiento: no se recuerda */
  }
}
