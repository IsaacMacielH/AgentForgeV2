import { describe, expect, it } from "vitest";
import type { ConversationInfo } from "./generated/ConversationInfo";
import { pickMiniConversation, recentMiniConversations } from "./miniChatView";

function mkInfo(
  id: string,
  opts: {
    updated_at_ms?: number;
    archivada?: boolean;
    tarea?: string | null;
    grupo?: string | null;
  } = {},
): ConversationInfo {
  return {
    conversacion: {
      id,
      espacio: "esp-1",
      titulo: `Conversación ${id}`,
      titulo_manual: false,
      raices: [],
      forma_trabajo: "directo",
      modo_permisos: "preguntar",
      preajuste_permisos: null,
      agente_sesion: null,
      agente: "fake",
      modelo: null,
      esfuerzo: null,
      sin_ver: false,
      fijada: false,
      archivada: opts.archivada ?? false,
      tarea: opts.tarea ?? null,
      equipo: { apagados: [], modelos: [] },
      uso: {
        tokens_entrada: 0,
        tokens_salida: 0,
        coste_micro_usd: 0,
        turnos: 0,
        contexto_tokens: null,
        contexto_ventana: null,
      },
      objetivo: null,
      grupo: opts.grupo ?? null,
      resumen: null,
      sugerencia: null,
      en_curso: true,
      carpeta: null,
      revision: null,
      revisa_a: null,
      bifurcada_de: null,
      anthill: { modelos: [], narrador: null },
      hormiga: null,
    },
    turn: { state: "idle" },
    updated_at_ms: opts.updated_at_ms ?? 1000,
    en_cola: [],
    comandos_proyecto: [],
  };
}

describe("recentMiniConversations", () => {
  it("filtra archivadas, workers y carriles", () => {
    const list = [
      mkInfo("normal-1", { updated_at_ms: 100 }),
      mkInfo("archivada", { archivada: true, updated_at_ms: 200 }),
      mkInfo("worker", { tarea: "task-1", updated_at_ms: 300 }),
      mkInfo("carril", { grupo: "grp-1", updated_at_ms: 400 }),
      mkInfo("normal-2", { updated_at_ms: 500 }),
    ];
    const result = recentMiniConversations(list);
    expect(result.map((c) => c.conversacion.id)).toEqual(["normal-2", "normal-1"]);
  });

  it("devuelve como máximo 10 ordenadas de más reciente a más antigua", () => {
    const list = Array.from({ length: 15 }, (_, i) =>
      mkInfo(`c-${i}`, { updated_at_ms: i * 10 }),
    );
    const result = recentMiniConversations(list);
    expect(result).toHaveLength(10);
    expect(result[0].conversacion.id).toBe("c-14");
    expect(result[9].conversacion.id).toBe("c-5");
  });
});

describe("pickMiniConversation", () => {
  it("devuelve null si no hay candidatas", () => {
    expect(pickMiniConversation([], "c-1")).toBeNull();
    expect(pickMiniConversation([], null)).toBeNull();
  });

  it("devuelve la recordada si existe entre las candidatas", () => {
    const candidates = [
      mkInfo("c-1", { updated_at_ms: 200 }),
      mkInfo("c-2", { updated_at_ms: 100 }),
    ];
    expect(pickMiniConversation(candidates, "c-2")).toBe("c-2");
  });

  it("devuelve la más reciente si la recordada ya no existe o es null", () => {
    const candidates = [
      mkInfo("c-reciente", { updated_at_ms: 200 }),
      mkInfo("c-antigua", { updated_at_ms: 100 }),
    ];
    expect(pickMiniConversation(candidates, "desconocida")).toBe("c-reciente");
    expect(pickMiniConversation(candidates, null)).toBe("c-reciente");
  });
});
