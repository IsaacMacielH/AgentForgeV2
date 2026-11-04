import { describe, expect, it } from "vitest";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import { BLANK_TITLE, blankConversation, projectsOf } from "./projects";

const espacio = (id: string, nombre: string, carpeta: string | null): Espacio => ({
  id,
  nombre,
  carpeta_identidad: carpeta,
  diseno_paneles: null,
});

function conversation(
  id: string,
  space: string,
  extra: {
    titulo?: string;
    tarea?: string | null;
    turn?: ConversationInfo["turn"];
    updated?: number;
  } = {},
): ConversationInfo {
  return {
    conversacion: {
      id,
      espacio: space,
      titulo: extra.titulo ?? "Arreglar el login",
      tarea: extra.tarea ?? null,
    } as ConversationInfo["conversacion"],
    turn: extra.turn ?? { state: "idle" },
    updated_at_ms: extra.updated ?? 0,
  };
}

describe("projectsOf", () => {
  it("ordena por la última actividad y descarta los espacios sin carpeta", () => {
    const projects = projectsOf({
      espacios: [
        espacio("e1", "viejo", "D:\viejo"),
        espacio("e2", "nuevo", "D:\nuevo"),
        espacio("e3", "suelto", null),
      ],
      conversations: [
        conversation("c1", "e1", { updated: 10 }),
        conversation("c2", "e2", { updated: 20 }),
        conversation("c3", "e2", { updated: 5 }),
      ],
    });
    expect(projects.map((project) => project.espacio.id)).toEqual(["e2", "e1"]);
    expect(projects[0]).toMatchObject({ carpeta: "D:\nuevo", lastMs: 20 });
  });

  it("a igualdad de actividad, por nombre", () => {
    const projects = projectsOf({
      espacios: [espacio("e1", "b", "D:\b"), espacio("e2", "a", "D:\a")],
      conversations: [],
    });
    expect(projects.map((project) => project.espacio.nombre)).toEqual(["a", "b"]);
  });
});

describe("blankConversation", () => {
  it("encuentra la conversación sin mensajes de ese proyecto", () => {
    const blank = conversation("c2", "e1", { titulo: BLANK_TITLE });
    const state = { conversations: [conversation("c1", "e1"), blank] };
    expect(blankConversation(state, "e1")).toBe(blank);
  });

  it("no la toma de otro proyecto ni la que tiene el turno ocupado", () => {
    const state = {
      conversations: [
        conversation("c1", "e2", { titulo: BLANK_TITLE }),
        conversation("c2", "e1", { titulo: BLANK_TITLE, turn: { state: "running" } }),
      ],
    };
    expect(blankConversation(state, "e1")).toBeUndefined();
  });

  it("no toma el hilo de un worker", () => {
    const state = { conversations: [conversation("c1", "e1", { titulo: BLANK_TITLE, tarea: "t1" })] };
    expect(blankConversation(state, "e1")).toBeUndefined();
  });
});
