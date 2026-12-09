import { describe, expect, it } from "vitest";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Espacio } from "./generated/Espacio";
import { chatsOf, projectsOf } from "./projects";

const espacio = (id: string, nombre: string, carpeta: string | null, chats = false): Espacio => ({
  id,
  nombre,
  carpeta_identidad: carpeta,
  diseno_paneles: null,
  equipo: null,
  acciones: [],
  chats,
  worktree_de: null,
  rama: null,
  retirado: false,
  preparacion: [],
  carpetas: [],
  anthill: { modelos: [], narrador: null },
});

function conversation(
  id: string,
  space: string,
  extra: {
    titulo?: string;
    tarea?: string | null;
    turn?: ConversationInfo["turn"];
    updated?: number;
    archivada?: boolean;
  } = {},
): ConversationInfo {
  return {
    conversacion: {
      id,
      espacio: space,
      titulo: extra.titulo ?? "Arreglar el login",
      tarea: extra.tarea ?? null,
      archivada: extra.archivada ?? false,
      hormiga: null,
    } as ConversationInfo["conversacion"],
    turn: extra.turn ?? { state: "idle" },
    updated_at_ms: extra.updated ?? 0,
    en_cola: [],
    comandos_proyecto: [],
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

  it("el espacio de los chats no es un proyecto, aunque tuviera carpeta", () => {
    const projects = projectsOf({
      espacios: [espacio("e1", "Apps", "D:\Apps"), espacio("e2", "Chats", null, true), espacio("e3", "Raro", "D:\Raro", true)],
      conversations: [conversation("c1", "e2", { updated: 50 }), conversation("c2", "e1", { updated: 10 })],
    });
    expect(projects.map((project) => project.espacio.id)).toEqual(["e1"]);
  });

  const worktree = (id: string, rama: string, de: string, retirado = false): Espacio => ({
    ...espacio(id, rama, `D:\\Apps.worktrees\\${id}`),
    worktree_de: de,
    rama,
    retirado,
  });

  it("un worktree va bajo su principal, con su rama, y no sale suelto", () => {
    const projects = projectsOf({
      espacios: [espacio("e1", "Apps", "D:\\Apps"), worktree("w1", "tarea/uno", "e1"), worktree("w2", "tarea/dos", "e1")],
      conversations: [conversation("c1", "w1", { updated: 10 }), conversation("c2", "w2", { updated: 30 })],
    });
    expect(projects.map((project) => project.espacio.id)).toEqual(["e1"]);
    expect(projects[0]?.branch).toBeNull();
    expect(projects[0]?.worktrees.map((project) => [project.espacio.id, project.branch])).toEqual([
      ["w2", "tarea/dos"],
      ["w1", "tarea/uno"],
    ]);
    expect(projects[0]?.worktrees[0]?.worktrees).toEqual([]);
  });

  it("un worktree retirado no sale, salvo que le quede una conversación sin archivar", () => {
    const projects = projectsOf({
      espacios: [
        espacio("e1", "Apps", "D:\\Apps"),
        worktree("w1", "vacia", "e1", true),
        worktree("w2", "archivada", "e1", true),
        worktree("w3", "viva", "e1", true),
      ],
      conversations: [
        conversation("c1", "w2", { archivada: true }),
        conversation("c2", "w3", { archivada: true }),
        conversation("c3", "w3"),
      ],
    });
    expect(projects[0]?.worktrees.map((project) => project.espacio.id)).toEqual(["w3"]);
  });

  it("un worktree cuyo principal ya no existe sale como un proyecto más", () => {
    const projects = projectsOf({
      espacios: [espacio("e1", "Apps", "D:\\Apps"), worktree("w1", "huerfana", "e9")],
      conversations: [conversation("c1", "w1", { updated: 10 })],
    });
    expect(projects.map((project) => project.espacio.id)).toEqual(["w1", "e1"]);
    expect(projects[0]).toMatchObject({ branch: "huerfana", worktrees: [] });
  });
});

describe("chatsOf", () => {
  it("las conversaciones del espacio de los chats, la más reciente primero, sin workers ni archivadas", () => {
    const chats = chatsOf({
      espacios: [espacio("e1", "Apps", "D:\Apps"), espacio("e2", "Chats", null, true)],
      conversations: [
        conversation("c1", "e2", { updated: 10 }),
        conversation("c2", "e2", { updated: 30 }),
        conversation("c3", "e1", { updated: 40 }),
        conversation("c4", "e2", { updated: 50, tarea: "t1" }),
        conversation("c5", "e2", { updated: 60, archivada: true }),
        conversation("c6", "e2", { updated: 20 }),
      ],
    });
    expect(chats.map((info) => info.conversacion.id)).toEqual(["c2", "c6", "c1"]);
  });

  it("sin espacio de chats, ninguno", () => {
    expect(
      chatsOf({ espacios: [espacio("e1", "Apps", "D:\Apps")], conversations: [conversation("c1", "e1")] }),
    ).toEqual([]);
  });
});
