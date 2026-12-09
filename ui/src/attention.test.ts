import { describe, expect, it } from "vitest";
import { attentionOf, inboxItems, nextConversation, rollup } from "./attention";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { PendingApproval } from "./generated/PendingApproval";
import type { TurnState } from "./generated/TurnState";

const info = (id: string, turn: TurnState, sinVer = false, updated = 1): ConversationInfo => ({
  conversacion: {
    id,
    espacio: "e",
    titulo: `Título ${id}`,
    titulo_manual: false,
    raices: [],
    forma_trabajo: "directo",
    modo_permisos: "preguntar",
    preajuste_permisos: null,
    agente_sesion: null,
    agente: "claude",
    modelo: null,
    esfuerzo: null,
    sin_ver: sinVer,
    fijada: false,
    archivada: false,
    tarea: null,
    equipo: { apagados: [], modelos: [] },
    uso: { tokens_entrada: 0, tokens_salida: 0, coste_micro_usd: 0, turnos: 0, contexto_tokens: null, contexto_ventana: null },
    objetivo: null,
    grupo: null,
    resumen: null,
    sugerencia: null,
    en_curso: false,
    carpeta: null,
    revision: null,
    revisa_a: null,
    bifurcada_de: null,
    anthill: { modelos: [], narrador: null },
    hormiga: null,
  },
  turn,
  updated_at_ms: updated,
  en_cola: [],
  comandos_proyecto: [],
});

const approval = (id: string, conversation: string, created: number): PendingApproval => ({
  id,
  conversation,
  tool: "Write",
  summary: "Claude quiere escribir a.txt",
  reason: "Pregunta.",
  preview: { kind: "raw", input: "" } as unknown as PendingApproval["preview"],
  remember_subject: null,
  remember_blocked: null,
  durable: false,
  created_at_ms: created,
});

const failed: TurnState = { state: "failed", kind: "other", message: "se rompió" };

describe("los estados", () => {
  it("cada situación tiene el suyo", () => {
    expect(attentionOf(info("a", { state: "idle" }), [])).toBe("idle");
    expect(attentionOf(info("a", { state: "idle" }, true), [])).toBe("done");
    expect(attentionOf(info("a", { state: "running" }), [])).toBe("working");
    expect(attentionOf(info("a", failed, true), [])).toBe("failed");
    expect(attentionOf(info("a", failed, false), [])).toBe("idle");
    expect(attentionOf(info("a", { state: "interrupted" }), [])).toBe("unknown");
    expect(attentionOf(info("a", { state: "waiting_decision" }), [])).toBe("blocked");
  });

  it("una petición gana a todo, también a un turno en marcha", () => {
    expect(attentionOf(info("a", { state: "running" }), [approval("p", "a", 1)])).toBe("blocked");
    expect(attentionOf(info("a", { state: "running" }), [approval("p", "b", 1)])).toBe("working");
  });

  it("hacia arriba se propaga lo que más necesita", () => {
    expect(rollup(["idle", "working", "blocked"])).toBe("blocked");
    expect(rollup(["idle", "done", "working"])).toBe("done");
    expect(rollup(["unknown", "idle"])).toBe("unknown");
    expect(rollup([])).toBe("idle");
  });
});

describe("el Inbox", () => {
  const conversations = [
    info("hecha", { state: "idle" }, true, 5),
    info("falla", failed, true, 4),
    info("pide", { state: "running" }, false, 3),
    info("nada", { state: "idle" }, false, 2),
    info("vista", failed, false, 1),
  ];
  const approvals = [approval("p2", "pide", 20), approval("p1", "pide", 10)];

  it("va en orden: peticiones, fallos y terminados, sin lo que no necesita nada", () => {
    const items = inboxItems(conversations, approvals);
    expect(items.map((item) => [item.kind, item.conversation])).toEqual([
      ["approval", "pide"],
      ["approval", "pide"],
      ["failed", "falla"],
      ["done", "hecha"],
    ]);
    const first = items[0];
    expect(first.kind === "approval" && first.approval.id).toBe("p1");
    expect(first.title).toBe("Título pide");
  });

  it("lo archivado no pide atención", () => {
    const archived = info("vieja", { state: "idle" }, true, 9);
    archived.conversacion.archivada = true;
    expect(inboxItems([archived], []).map((item) => item.conversation)).toEqual([]);
  });

  it("sin nada, está vacío", () => {
    expect(inboxItems([info("a", { state: "idle" })], [])).toEqual([]);
  });

  it("Ctrl+J recorre las conversaciones sin repetir y da la vuelta", () => {
    const items = inboxItems(conversations, approvals);
    expect(nextConversation(items, null)).toBe("pide");
    expect(nextConversation(items, "pide")).toBe("falla");
    expect(nextConversation(items, "falla")).toBe("hecha");
    expect(nextConversation(items, "hecha")).toBe("pide");
    expect(nextConversation(items, "nada")).toBe("pide");
    expect(nextConversation([], "a")).toBeNull();
  });
});

describe("el Inbox dice cuándo una petición es de un worker", () => {
  it("el worker de Orquestar lleva «Worker ·» delante de su título", () => {
    const worker = info("w", { state: "waiting_decision" });
    worker.conversacion.tarea = "t1";
    const [item] = inboxItems([worker], [approval("p", "w", 1)]);
    expect(item.title).toBe("Worker · Título w");
  });

  it("el de un hormiguero, «Worker · parser»", () => {
    const worker = info("w", { state: "waiting_decision" });
    worker.conversacion.titulo = "Anthill · parser";
    worker.conversacion.hormiga = { hormiguero: "coord", nombre: "parser" };
    const [item] = inboxItems([worker], [approval("p", "w", 1)]);
    expect(item.title).toBe("Worker · parser");
  });

  it("una conversación normal sigue con su título", () => {
    const [item] = inboxItems([info("a", { state: "waiting_decision" })], [approval("p", "a", 1)]);
    expect(item.title).toBe("Título a");
  });
});
