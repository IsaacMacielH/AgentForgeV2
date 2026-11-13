import { describe, expect, it } from "vitest";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import { projectsOf } from "./projects";

const espacio = (id: string, nombre: string, carpeta: string | null): Espacio => ({
  id,
  nombre,
  carpeta_identidad: carpeta,
  diseno_paneles: null,
  equipo: null,
  acciones: [],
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
    en_cola: [],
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
