import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  loadView,
  saveView,
  DEFAULT_VIEW,
  applyFilters,
  sortConversations as sortConvs,
  groupByProject,
  groupByStatus,
  hasGit,
  buildProjectTree,
  isWorker,
  orchestratorIdOf,
  inWorkOf,
  foldersOf,
  ATTENTION_LABEL,
  type ListEntry,
  withMultiRuns,
  visibleOfEspacio,
} from "./sidebarView";
import type { CarpetaConversaciones } from "./generated/CarpetaConversaciones";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { Tarea } from "./generated/Tarea";
import type { PendingApproval } from "./generated/PendingApproval";

// ---------------------------------------------------------------------------
// Helpers de construcción de datos de prueba
// ---------------------------------------------------------------------------

function mkEspacio(id: string, nombre: string, carpetas: CarpetaConversaciones[] = []): Espacio {
  return { id, nombre, carpeta_identidad: null, diseno_paneles: null, equipo: null, acciones: [], chats: false, worktree_de: null, rama: null, retirado: false, preparacion: [], carpetas, anthill: { modelos: [], narrador: null } };
}

function mkTurnState(state: "idle" | "running" | "failed" | "waiting_decision" | "queued" | "interrupted"): ConversationInfo["turn"] {
  if (state === "idle") return { state: "idle" };
  if (state === "running") return { state: "running" };
  if (state === "waiting_decision") return { state: "waiting_decision" };
  if (state === "interrupted") return { state: "interrupted" };
  if (state === "queued") return { state: "queued", reason: "", can_use_worktree: false };
  // failed
  return { state: "failed", kind: "other", message: "" };
}

function mkInfo(
  id: string,
  espacioId: string,
  opts: {
    titulo?: string;
    sin_ver?: boolean;
    turnState?: "idle" | "running" | "failed" | "waiting_decision" | "queued" | "interrupted";
    updated_at_ms?: number;
    tarea?: string | null;
    fijada?: boolean;
    archivada?: boolean;
    en_curso?: boolean;
    carpeta?: string | null;
    grupo?: string | null;
    revisa_a?: string | null;
    /** Es el hilo de un worker de este hormiguero (el id de su coordinador). */
    hormiguero?: string;
  } = {},
): ConversationInfo {
  return {
    conversacion: {
      id,
      espacio: espacioId,
      titulo: opts.titulo ?? id,
      titulo_manual: false,
      raices: [],
      forma_trabajo: "directo",
      modo_permisos: "preguntar",
      preajuste_permisos: null,
      agente_sesion: null,
      agente: "fake",
      modelo: null,
      esfuerzo: null,
      sin_ver: opts.sin_ver ?? false,
      fijada: opts.fijada ?? false,
      archivada: opts.archivada ?? false,
      tarea: opts.tarea ?? null,
      equipo: { apagados: [], modelos: [] },
      uso: { tokens_entrada: 0, tokens_salida: 0, coste_micro_usd: 0, turnos: 0, contexto_tokens: null, contexto_ventana: null },
      objetivo: null,
      grupo: opts.grupo ?? null,
      resumen: null,
      sugerencia: null,
      en_curso: opts.en_curso ?? false,
      carpeta: opts.carpeta ?? null,
      revision: null,
      revisa_a: opts.revisa_a ?? null,
      bifurcada_de: null,
      anthill: { modelos: [], narrador: null },
      hormiga: opts.hormiguero ? { hormiguero: opts.hormiguero, nombre: id } : null,
    },
    turn: mkTurnState(opts.turnState ?? "idle"),
    updated_at_ms: opts.updated_at_ms ?? 1000,
    en_cola: [],
    comandos_proyecto: [],
  };
}

function mkTarea(id: string, conversacion: string, orquestador: string): Tarea {
  return {
    id,
    conversacion,
    padre: null,
    profundidad: 1,
    agente: "fake",
    raices: [],
    estado: "en_curso",
    encargo: "test",
    resultado: null,
    orquestador,
    depende_de: [],
    worktree: null,
    worktree_pendiente: null,
    entregado: null,
    notificada: false,
    nota: null,
    push_permitido: false,
    rol: null,
    instrucciones_rol: null,
    creada_ms: 0,
  };
}

function mkApproval(id: string, conversation: string): PendingApproval {
  return {
    id,
    conversation,
    created_at_ms: 0,
    tool: "write_file",
    summary: "quiere escribir",
    reason: "prueba",
    preview: { type: "file", path: "a.txt", content: null },
    remember_subject: null,
    remember_blocked: null,
    durable: false,
  };
}

// ---------------------------------------------------------------------------
// Tests de loadView / saveView
// ---------------------------------------------------------------------------

describe("loadView / saveView", () => {
  const storeFn: Record<string, string> = {};

  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storeFn[k] ?? null,
      setItem: (k: string, v: string) => { storeFn[k] = v; },
      removeItem: (k: string) => { delete storeFn[k]; },
    });
    Object.keys(storeFn).forEach((k) => delete storeFn[k]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("devuelve los valores por defecto si no hay nada guardado", () => {
    const v = loadView();
    expect(v).toEqual(DEFAULT_VIEW);
  });

  it("roundtrip: lo que se guarda se puede leer", () => {
    const custom = { ...DEFAULT_VIEW, groupBy: "none" as const, filterUnread: true };
    saveView(custom);
    expect(loadView()).toEqual(custom);
  });

  it("valores inválidos vuelven a los por defecto", () => {
    localStorage.setItem("af.sidebar.vista", JSON.stringify({ groupBy: "INVALIDO" }));
    expect(loadView().groupBy).toBe(DEFAULT_VIEW.groupBy);
  });

  it("una vista guardada sin showInWork se lee como true", () => {
    localStorage.setItem("af.sidebar.vista", JSON.stringify({ groupBy: "none" }));
    expect(loadView().showInWork).toBe(true);
  });

  it("JSON corrupto vuelve a los por defecto", () => {
    localStorage.setItem("af.sidebar.vista", "{ corrupto");
    expect(loadView()).toEqual(DEFAULT_VIEW);
  });
});

// ---------------------------------------------------------------------------
// Tests de inWorkOf
// ---------------------------------------------------------------------------

describe("inWorkOf", () => {
  it("deja fuera workers, carriles de multi-run y archivadas, y ordena de más reciente a más antigua", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true, updated_at_ms: 1000 }),
      mkInfo("c2", "e1", { en_curso: true, updated_at_ms: 3000 }),
      mkInfo("worker", "e1", { en_curso: true, tarea: "t1", updated_at_ms: 4000 }),
      mkInfo("carril", "e1", { en_curso: true, grupo: "g1", updated_at_ms: 4500 }),
      mkInfo("archivada", "e1", { en_curso: true, archivada: true, updated_at_ms: 5000 }),
      mkInfo("hecha", "e1", { en_curso: false, updated_at_ms: 2000 }),
    ];
    const result = inWorkOf(convs);
    expect(result.map((c) => c.conversacion.id)).toEqual(["c2", "c1"]);
  });

  it("un worker de un hormiguero en curso no está en inWorkOf", () => {
    const convs = [
      mkInfo("coord", "e1", { en_curso: true }),
      mkInfo("parser", "e1", { en_curso: true, hormiguero: "coord" }),
    ];
    expect(inWorkOf(convs).map((c) => c.conversacion.id)).toEqual(["coord"]);
  });

  it("un carril de multi-run en curso no está en inWorkOf", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true }),
      mkInfo("carril", "e1", { en_curso: true, grupo: "g1" }),
    ];
    const result = inWorkOf(convs);
    expect(result.map((c) => c.conversacion.id)).toEqual(["c1"]);
  });

  it("una conversación con revisa_a en curso no está en inWorkOf", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true }),
      mkInfo("revisor", "e1", { en_curso: true, revisa_a: "c1" }),
    ];
    const result = inWorkOf(convs);
    expect(result.map((c) => c.conversacion.id)).toEqual(["c1"]);
  });

  it("las fijadas van arriba, y entre ellas de más reciente a más antigua", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true, updated_at_ms: 1000, fijada: true }),
      mkInfo("c2", "e1", { en_curso: true, updated_at_ms: 3000, fijada: false }),
      mkInfo("c3", "e1", { en_curso: true, updated_at_ms: 2000, fijada: true }),
    ];
    const result = inWorkOf(convs);
    expect(result.map((c) => c.conversacion.id)).toEqual(["c3", "c1", "c2"]);
  });
});

// ---------------------------------------------------------------------------
// Tests de applyFilters
// ---------------------------------------------------------------------------

describe("applyFilters", () => {
  const noApprovals: PendingApproval[] = [];
  const noTareas: Tarea[] = [];

  it("sin filtros, pasa todo", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "e1", { sin_ver: true })];
    const result = applyFilters(convs, noApprovals, noTareas, { ...DEFAULT_VIEW });
    expect(result).toHaveLength(2);
  });

  it("las archivadas salen solo en su vista, y las demás no", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "e1", { archivada: true })];
    const normal = applyFilters(convs, noApprovals, noTareas, { ...DEFAULT_VIEW });
    expect(normal.map((c) => c.conversacion.id)).toEqual(["c1"]);
    const archived = applyFilters(convs, noApprovals, noTareas, { ...DEFAULT_VIEW, onlyArchived: true });
    expect(archived.map((c) => c.conversacion.id)).toEqual(["c2"]);
  });

  it("filterUnread: solo las sin ver", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "e1", { sin_ver: true })];
    const result = applyFilters(convs, noApprovals, noTareas, { ...DEFAULT_VIEW, filterUnread: true });
    expect(result).toHaveLength(1);
    expect(result[0].conversacion.id).toBe("c2");
  });

  it("filterBlocked: solo las bloqueadas (waiting_decision o approval pendiente)", () => {
    const convs = [
      mkInfo("c1", "e1"),
      mkInfo("c2", "e1", { turnState: "waiting_decision" }),
      mkInfo("c3", "e1"),
    ];
    const approvals = [mkApproval("a1", "c3")];
    const result = applyFilters(convs, approvals, noTareas, { ...DEFAULT_VIEW, filterBlocked: true });
    expect(result.map((c) => c.conversacion.id)).toEqual(expect.arrayContaining(["c2", "c3"]));
    expect(result).toHaveLength(2);
  });

  it("filterHideWorkers: oculta los workers", () => {
    const tarea = mkTarea("t1", "worker1", "orq1");
    const convs = [mkInfo("orq1", "e1"), mkInfo("worker1", "e1", { tarea: "t1" })];
    const result = applyFilters(convs, noApprovals, [tarea], {
      ...DEFAULT_VIEW,
      filterHideWorkers: true,
    });
    expect(result).toHaveLength(1);
    expect(result[0].conversacion.id).toBe("orq1");
  });

  it("filterHideWorkers: también oculta los workers de un hormiguero", () => {
    const convs = [mkInfo("coord", "e1"), mkInfo("parser", "e1", { hormiguero: "coord" })];
    const result = applyFilters(convs, noApprovals, [], { ...DEFAULT_VIEW, filterHideWorkers: true });
    expect(result.map((c) => c.conversacion.id)).toEqual(["coord"]);
  });

  it("filtros combinados: sin ver y sin workers", () => {
    const tarea = mkTarea("t1", "w1", "o1");
    const convs = [
      mkInfo("o1", "e1", { sin_ver: true }),
      mkInfo("w1", "e1", { tarea: "t1", sin_ver: true }),
      mkInfo("c3", "e1"),
    ];
    const result = applyFilters(convs, noApprovals, [tarea], {
      ...DEFAULT_VIEW,
      filterUnread: true,
      filterHideWorkers: true,
    });
    expect(result).toHaveLength(1);
    expect(result[0].conversacion.id).toBe("o1");
  });
});

// ---------------------------------------------------------------------------
// Tests de sortConversations
// ---------------------------------------------------------------------------

describe("sortConversations", () => {
  it("por actividad: la más reciente arriba", () => {
    const convs = [
      mkInfo("c1", "e1", { updated_at_ms: 1000 }),
      mkInfo("c2", "e1", { updated_at_ms: 3000 }),
      mkInfo("c3", "e1", { updated_at_ms: 2000 }),
    ];
    const sorted = sortConvs(convs, "activity");
    expect(sorted.map((c) => c.conversacion.id)).toEqual(["c2", "c3", "c1"]);
  });

  it("las fijadas van arriba y entre ellas manda el orden elegido", () => {
    const convs = [
      mkInfo("c1", "e1", { titulo: "Zorro", updated_at_ms: 9000 }),
      mkInfo("c2", "e1", { titulo: "Mapa", updated_at_ms: 1000, fijada: true }),
      mkInfo("c3", "e1", { titulo: "Árbol", updated_at_ms: 2000, fijada: true }),
      mkInfo("c4", "e1", { titulo: "Boda", updated_at_ms: 5000 }),
    ];
    expect(sortConvs(convs, "activity").map((c) => c.conversacion.id)).toEqual(["c3", "c2", "c1", "c4"]);
    expect(sortConvs(convs, "title").map((c) => c.conversacion.id)).toEqual(["c3", "c2", "c4", "c1"]);
  });

  it("por título: A–Z en español", () => {
    const convs = [
      mkInfo("c1", "e1", { titulo: "Zorro" }),
      mkInfo("c2", "e1", { titulo: "Ángel" }),
      mkInfo("c3", "e1", { titulo: "Mapa" }),
    ];
    const sorted = sortConvs(convs, "title");
    // localeCompare con es: Ángel < Mapa < Zorro
    expect(sorted[0].conversacion.titulo).toBe("Ángel");
    expect(sorted[2].conversacion.titulo).toBe("Zorro");
  });

  it("no muta el array original", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "e1")];
    const copy = [...convs];
    sortConvs(convs, "activity");
    expect(convs).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
// Tests de groupByProject
// ---------------------------------------------------------------------------

describe("groupByProject", () => {
  const e1 = mkEspacio("e1", "Zeta");
  const e2 = mkEspacio("e2", "Alpha");

  it("omite proyectos sin conversaciones visibles", () => {
    const convs = [mkInfo("c1", "e1")];
    const groups = groupByProject(convs, [e1, e2], "name", "activity");
    expect(groups).toHaveLength(1);
    expect(groups[0].espacio.id).toBe("e1");
  });

  it("ordena proyectos por nombre A–Z", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "e2")];
    const groups = groupByProject(convs, [e1, e2], "name", "activity");
    expect(groups[0].espacio.id).toBe("e2"); // Alpha < Zeta
    expect(groups[1].espacio.id).toBe("e1");
  });

  it("ordena proyectos por última actividad", () => {
    const convs = [
      mkInfo("c1", "e1", { updated_at_ms: 1000 }),
      mkInfo("c2", "e2", { updated_at_ms: 2000 }),
    ];
    const groups = groupByProject(convs, [e1, e2], "activity", "activity");
    expect(groups[0].espacio.id).toBe("e2"); // más reciente
  });

  const wt = (id: string, rama: string, de: string): Espacio => ({ ...mkEspacio(id, rama), worktree_de: de, rama });

  it("un worktree va dentro de su principal y no sale suelto", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "w1"), mkInfo("c3", "w2")];
    const groups = groupByProject(convs, [e1, e2, wt("w1", "zz/uno", "e1"), wt("w2", "aa/dos", "e1")], "name", "activity");
    expect(groups.map((g) => g.espacio.id)).toEqual(["e1"]);
    expect(groups[0].conversations.map((c) => c.conversacion.id)).toEqual(["c1"]);
    expect(groups[0].worktrees.map((g) => [g.espacio.id, g.conversations.map((c) => c.conversacion.id)])).toEqual([
      ["w2", ["c3"]],
      ["w1", ["c2"]],
    ]);
  });

  it("un principal sin conversaciones propias sale si un worktree suyo las tiene; un worktree sin ellas, no", () => {
    const groups = groupByProject([mkInfo("c1", "w1")], [e1, wt("w1", "uno", "e1"), wt("w2", "dos", "e1")], "name", "activity");
    expect(groups.map((g) => g.espacio.id)).toEqual(["e1"]);
    expect(groups[0].conversations).toEqual([]);
    expect(groups[0].worktrees.map((g) => g.espacio.id)).toEqual(["w1"]);
  });

  it("un worktree cuyo principal ya no existe es un proyecto más", () => {
    const groups = groupByProject([mkInfo("c1", "w1")], [e1, wt("w1", "huerfana", "e9")], "name", "activity");
    expect(groups.map((g) => [g.espacio.id, g.worktrees.length])).toEqual([["w1", 0]]);
  });

  it("por actividad, cuenta también la de sus worktrees", () => {
    const convs = [
      mkInfo("c1", "e1", { updated_at_ms: 1000 }),
      mkInfo("c2", "e2", { updated_at_ms: 2000 }),
      mkInfo("c3", "w1", { updated_at_ms: 3000 }),
    ];
    const groups = groupByProject(convs, [e1, e2, wt("w1", "uno", "e1")], "activity", "activity");
    expect(groups.map((g) => g.espacio.id)).toEqual(["e1", "e2"]);
  });

  it("con showInWork, una conversación en curso no sale bajo su proyecto y sin él sí", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true }),
      mkInfo("c2", "e1", { en_curso: false }),
    ];
    const withShow = groupByProject(convs, [e1], "name", "activity", true);
    expect(withShow[0].conversations.map((c) => c.conversacion.id)).toEqual(["c2"]);

    const withoutShow = groupByProject(convs, [e1], "name", "activity", false);
    expect(withoutShow[0].conversations.map((c) => c.conversacion.id)).toEqual(
      expect.arrayContaining(["c1", "c2"]),
    );
    expect(withoutShow[0].conversations).toHaveLength(2);
  });

  it("un carril de multi-run en curso sigue en su proyecto con showInWork encendido", () => {
    const convs = [
      mkInfo("carril", "e1", { en_curso: true, grupo: "g1" }),
      mkInfo("c2", "e1", { en_curso: false }),
    ];
    const withShow = groupByProject(convs, [e1], "name", "activity", true);
    expect(withShow[0].conversations.map((c) => c.conversacion.id)).toEqual(
      expect.arrayContaining(["carril", "c2"]),
    );
    expect(withShow[0].conversations).toHaveLength(2);
  });

  it("un revisor en curso sigue en su proyecto con showInWork encendido", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true }),
      mkInfo("revisor", "e1", { en_curso: true, revisa_a: "c1" }),
      mkInfo("c2", "e1", { en_curso: false }),
    ];
    const withShow = groupByProject(convs, [e1], "name", "activity", true);
    expect(withShow[0].conversations.map((c) => c.conversacion.id)).toEqual(
      expect.arrayContaining(["revisor", "c2"]),
    );
    expect(withShow[0].conversations).toHaveLength(2);
  });
});

describe("visibleOfEspacio", () => {
  const e1 = mkEspacio("e1", "Proyecto 1");
  const e2 = mkEspacio("e2", "Proyecto 2");

  it("devuelve todas las conversaciones del espacio, incluidas las que tienen en_curso", () => {
    const convs = [
      mkInfo("c1", "e1", { en_curso: true }),
      mkInfo("c2", "e1", { en_curso: false }),
      mkInfo("c3", "e2", { en_curso: true }),
    ];
    const res = visibleOfEspacio(convs, e1);
    expect(res.map((c) => c.conversacion.id)).toEqual(["c1", "c2"]);

    const resById = visibleOfEspacio(convs, "e1");
    expect(resById.map((c) => c.conversacion.id)).toEqual(["c1", "c2"]);
  });

  it("devuelve lista vacía si el espacio no tiene conversaciones visibles", () => {
    const convs = [mkInfo("c1", "e1")];
    expect(visibleOfEspacio(convs, e2)).toEqual([]);
  });
});

describe("foldersOf", () => {
  it("foldersOf agrupa y ordena", () => {
    const carpetas: CarpetaConversaciones[] = [
      { id: "f2", nombre: "Zeta" },
      { id: "f1", nombre: "Alpha" },
    ];
    const espacio = mkEspacio("e1", "Proyecto", carpetas);
    const convs = [
      mkInfo("c1", "e1", { carpeta: "f1" }),
      mkInfo("c2", "e1", { carpeta: "f2" }),
      mkInfo("c3", "e1", { carpeta: "f1" }),
      mkInfo("c4", "e1", { carpeta: null }),
    ];

    const result = foldersOf({ espacio }, convs);
    expect(result).toHaveLength(2);
    // Orden alfabético: Alpha antes que Zeta
    expect(result[0].folder.nombre).toBe("Alpha");
    expect(result[0].conversations.map((c) => c.conversacion.id)).toEqual(["c1", "c3"]);
    expect(result[1].folder.nombre).toBe("Zeta");
    expect(result[1].conversations.map((c) => c.conversacion.id)).toEqual(["c2"]);
  });
});

describe("hasGit", () => {
  const raiz = (es_git: boolean) =>
    ({ id: "r", ruta: "D:\\Apps", es_git }) as ConversationInfo["conversacion"]["raices"][number];
  const withRoots = (id: string, espacio: string, raices: ConversationInfo["conversacion"]["raices"]) => {
    const info = mkInfo(id, espacio);
    return { ...info, conversacion: { ...info.conversacion, raices } };
  };

  it("si alguna conversación del proyecto trabaja en un repositorio Git", () => {
    const e1 = mkEspacio("e1", "Apps");
    expect(hasGit(e1, [withRoots("c1", "e1", [raiz(false)]), withRoots("c2", "e1", [raiz(true)])])).toBe(true);
    expect(hasGit(e1, [withRoots("c1", "e1", [raiz(false)]), withRoots("c2", "e2", [raiz(true)])])).toBe(false);
    expect(hasGit(e1, [])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Tests de groupByStatus
// ---------------------------------------------------------------------------

describe("groupByStatus", () => {
  it("agrupa por atención y omite secciones vacías", () => {
    const convs = [
      mkInfo("c1", "e1", { turnState: "running" }),
      mkInfo("c2", "e1", { sin_ver: true }),
      mkInfo("c3", "e1"), // idle, sin_ver false
    ];
    const groups = groupByStatus(convs, [], "activity");
    // working, done, idle
    const labels = groups.map((g) => g.label);
    expect(labels).toContain(ATTENTION_LABEL["working"]);
    expect(labels).toContain(ATTENTION_LABEL["done"]);
    expect(labels).toContain(ATTENTION_LABEL["idle"]);
    expect(labels).not.toContain(ATTENTION_LABEL["blocked"]);
  });

  it("blocked aparece primero", () => {
    const convs = [
      mkInfo("c1", "e1"),
      mkInfo("c2", "e1", { turnState: "waiting_decision" }),
    ];
    const groups = groupByStatus(convs, [], "activity");
    expect(groups[0].attention).toBe("blocked");
  });
});

// ---------------------------------------------------------------------------
// Tests de buildProjectTree
// ---------------------------------------------------------------------------

describe("buildProjectTree", () => {
  it("separa top de workers", () => {
    const tarea = mkTarea("t1", "w1", "o1");
    const convs = [mkInfo("o1", "e1"), mkInfo("w1", "e1", { tarea: "t1" })];
    const { top, workersOf } = buildProjectTree(convs, [tarea]);
    expect(top.map((c) => c.conversacion.id)).toEqual(["o1"]);
    expect(workersOf("o1").map((c) => c.conversacion.id)).toEqual(["w1"]);
  });

  it("un worker cuyo orquestador no está en la lista queda en top", () => {
    const tarea = mkTarea("t1", "w1", "EXTERNO");
    const convs = [mkInfo("w1", "e1", { tarea: "t1" })];
    const { top } = buildProjectTree(convs, [tarea]);
    expect(top).toHaveLength(1);
  });

  it("los workers de un hormiguero cuelgan de su coordinador, el de su hormiguero", () => {
    const convs = [mkInfo("coord", "e1"), mkInfo("parser", "e1", { hormiguero: "coord" })];
    const { top, workersOf } = buildProjectTree(convs, []);
    expect(top.map((c) => c.conversacion.id)).toEqual(["coord"]);
    expect(workersOf("coord").map((c) => c.conversacion.id)).toEqual(["parser"]);
  });

  it("con el coordinador en curso, que sale en «En curso», sus workers no quedan sueltos en el grupo", () => {
    const coord = mkInfo("coord", "e1", { en_curso: true });
    const parser = mkInfo("parser", "e1", { hormiguero: "coord", en_curso: true });
    // El grupo no tiene al coordinador: está en curso. Lo que se ve, sí.
    const { top, hormigasOf } = buildProjectTree([parser], [], [coord, parser], true);
    expect(top).toHaveLength(0);
    expect(hormigasOf("coord").map((c) => c.conversacion.id)).toEqual(["parser"]);
    // Sin «Mostrar En curso», el coordinador está en el grupo y sus workers cuelgan de él allí.
    const grupo = buildProjectTree([coord, parser], [], [coord, parser], false);
    expect(grupo.top.map((c) => c.conversacion.id)).toEqual(["coord"]);
    expect(grupo.workersOf("coord").map((c) => c.conversacion.id)).toEqual(["parser"]);
  });

  it("un worker de un hormiguero cuyo coordinador no está en la lista queda en top", () => {
    const { top } = buildProjectTree([mkInfo("parser", "e1", { hormiguero: "coord" })], []);
    expect(top).toHaveLength(1);
  });

  it("separa top de revisiones", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("r1", "e1", { revisa_a: "c1" })];
    const { top, reviewsOf } = buildProjectTree(convs, []);
    expect(top.map((c) => c.conversacion.id)).toEqual(["c1"]);
    expect(reviewsOf("c1").map((c) => c.conversacion.id)).toEqual(["r1"]);
  });

  it("una revision cuya conversacion revisada no está en la lista queda en top", () => {
    const convs = [mkInfo("r1", "e1", { revisa_a: "EXTERNO" })];
    const { top } = buildProjectTree(convs, []);
    expect(top).toHaveLength(1);
  });

  it("un revisor no sale en top si su revisada existe en allVisible aunque no esté en el grupo", () => {
    const projectConvs = [mkInfo("r1", "e1", { revisa_a: "c1" })];
    const allVisible = [mkInfo("c1", "e1", { en_curso: true }), mkInfo("r1", "e1", { revisa_a: "c1" })];
    const { top, reviewsOf } = buildProjectTree(projectConvs, [], allVisible);
    expect(top).toHaveLength(0);
    expect(reviewsOf("c1").map((c) => c.conversacion.id)).toEqual(["r1"]);
  });

  it("un revisor sí sale en top si su revisada no existe en allVisible", () => {
    const projectConvs = [mkInfo("r1", "e1", { revisa_a: "c_borrada" })];
    const allVisible = [mkInfo("c1", "e1"), mkInfo("r1", "e1", { revisa_a: "c_borrada" })];
    const { top } = buildProjectTree(projectConvs, [], allVisible);
    expect(top.map((c) => c.conversacion.id)).toEqual(["r1"]);
  });
});

// ---------------------------------------------------------------------------
// Tests de isWorker / orchestratorIdOf
// ---------------------------------------------------------------------------

describe("isWorker / orchestratorIdOf", () => {
  it("isWorker es false si no hay tarea", () => {
    const info = mkInfo("c1", "e1");
    expect(isWorker(info, [])).toBe(false);
  });

  it("isWorker es true si hay tarea correspondiente", () => {
    const tarea = mkTarea("t1", "w1", "o1");
    const info = mkInfo("w1", "e1", { tarea: "t1" });
    expect(isWorker(info, [tarea])).toBe(true);
  });

  it("un worker de un hormiguero es worker y su padre es el id de su hormiguero", () => {
    const info = mkInfo("parser", "e1", { hormiguero: "coord" });
    expect(isWorker(info, [])).toBe(true);
    expect(orchestratorIdOf(info, [])).toBe("coord");
  });

  it("orchestratorIdOf devuelve el orquestador correcto", () => {
    const tarea = mkTarea("t1", "w1", "o1");
    const info = mkInfo("w1", "e1", { tarea: "t1" });
    expect(orchestratorIdOf(info, [tarea])).toBe("o1");
  });
});

// ---------------------------------------------------------------------------
// withMultiRuns
// ---------------------------------------------------------------------------

function mkGrupo(id: string, carriles: string[]): GrupoParalelo {
  return {
    id,
    espacio: "e1",
    titulo: "Arregla el test",
    encargo: "Arregla el test",
    carriles: carriles.map((conversacion) => ({ conversacion, agente: "fake", modelo: null, error: null })),
    aislado: false,
    creado_ms: 0,
  };
}

describe("withMultiRuns", () => {
  const kinds = (entries: ListEntry[]) =>
    entries.map((entry) => (entry.kind === "conversation" ? entry.info.conversacion.id : `grupo:${entry.group.id}`));

  it("sin grupos, la misma lista", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("c2", "e1")];
    expect(kinds(withMultiRuns(convs, []))).toEqual(["c1", "c2"]);
  });

  it("los carriles no salen sueltos: el grupo va donde su carril más reciente", () => {
    const convs = sortConvs(
      [
        mkInfo("c1", "e1", { updated_at_ms: 5000 }),
        mkInfo("l1", "e1", { updated_at_ms: 1000 }),
        mkInfo("c2", "e1", { updated_at_ms: 3000 }),
        mkInfo("l2", "e1", { updated_at_ms: 4000 }),
      ],
      "activity",
    );
    const entries = withMultiRuns(convs, [mkGrupo("g1", ["l1", "l2"])]);
    expect(kinds(entries)).toEqual(["c1", "grupo:g1", "c2"]);
    const group = entries[1];
    // Debajo, sus carriles en el orden en que se pidieron.
    expect(group.kind === "multirun" && group.lanes.map((lane) => lane.conversacion.id)).toEqual(["l1", "l2"]);
  });

  it("ordenadas por título, el grupo sigue en la posición de su carril más reciente", () => {
    const convs = sortConvs(
      [
        mkInfo("l1", "e1", { titulo: "A", updated_at_ms: 9000 }),
        mkInfo("c1", "e1", { titulo: "B" }),
        mkInfo("l2", "e1", { titulo: "C", updated_at_ms: 1000 }),
      ],
      "title",
    );
    expect(kinds(withMultiRuns(convs, [mkGrupo("g1", ["l1", "l2"])]))).toEqual(["grupo:g1", "c1"]);
  });

  it("un grupo sin carriles en la lista no sale, y solo lleva los que se ven", () => {
    const convs = [mkInfo("c1", "e1"), mkInfo("l2", "e1")];
    const entries = withMultiRuns(convs, [mkGrupo("g1", ["l1", "l2"]), mkGrupo("g2", ["x1", "x2"])]);
    expect(kinds(entries)).toEqual(["c1", "grupo:g1"]);
    const group = entries[1];
    expect(group.kind === "multirun" && group.lanes.map((lane) => lane.conversacion.id)).toEqual(["l2"]);
  });
});
