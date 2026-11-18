import { describe, expect, it } from "vitest";
import type { PostTablero } from "./generated/PostTablero";
import {
  addressedTo,
  canalOf,
  type Filter,
  filterPosts,
  firstUnread,
  GROUP_MS,
  type Group,
  groupPosts,
  hasGap,
  mergePosts,
  pieces,
  postCounts,
  postsOfCanal,
  recipients,
} from "./anthillBoard";

const post = (seq: number, autor: string, texto = "", ms = seq * 1000, extra: Partial<PostTablero> = {}): PostTablero => ({
  seq,
  autor,
  texto,
  ms,
  tipo: "normal",
  menciones: [],
  todos: false,
  canal: null,
  ...extra,
});

describe("el tablero en la interfaz", () => {
  it("mezcla tandas sin repetir, ordenadas por seq, y la copia que ya estaba gana", () => {
    const merged = mergePosts([post(3, "a"), post(1, "b")], [post(2, "c"), post(1, "otro")]);
    expect(merged.map((p) => p.seq)).toEqual([1, 2, 3]);
    expect(merged.map((p) => p.autor)).toEqual(["b", "c", "a"]);
  });

  it("detecta si falta algún seq entre el primero y el último", () => {
    expect(hasGap([])).toBe(false);
    expect(hasGap([post(1, "a")])).toBe(false);
    expect(hasGap([post(1, "a"), post(2, "a")])).toBe(false);
    expect(hasGap([post(1, "a"), post(3, "a")])).toBe(true);
    // Lo que empieza más tarde no es un hueco: solo cuenta lo de en medio.
    expect(hasGap([post(2, "a"), post(3, "a")])).toBe(false);
  });

  it("los destinatarios son los nombrados, o todos", () => {
    expect(recipients(post(1, "a", "", 1000, { menciones: ["b", "c"] }))).toEqual(["b", "c"]);
    expect(recipients(post(1, "a", "", 1000, { todos: true }))).toEqual(["all"]);
  });

  it("un encargo sin menciones va dirigido a quien nombra su texto", () => {
    const names = ["coordinator", "uno"];
    // El núcleo publica el encargo antes de dar de alta al worker: llega sin menciones.
    const encargo = post(1, "coordinator", "@uno hola", 0, { tipo: "encargo" });
    expect(addressedTo(encargo, names)).toEqual(["uno"]);
    // Los demás mensajes usan las menciones que resolvió el núcleo.
    const normal = post(2, "uno", "@coordinator listo", 1_000, { menciones: ["coordinator"] });
    expect(addressedTo(normal, names)).toEqual(["coordinator"]);
    const todos = post(3, "coordinator", "@all ojo", 2_000, { todos: true });
    expect(addressedTo(todos, names)).toEqual(["all"]);
    // Un encargo que no nombra a nadie conocido no enseña destinatarios.
    const raro = post(4, "coordinator", "@nadie hola", 3_000, { tipo: "encargo" });
    expect(addressedTo(raro, names)).toEqual([]);
  });

  it("agrupa seguidos del mismo autor a menos de diez minutos, y otro autor corta", () => {
    const min = 60_000;
    const groups = groupPosts([
      post(1, "a", "uno", 0),
      post(2, "a", "dos", 9 * min),
      post(3, "b", "tres", 10 * min),
      post(4, "a", "cuatro", 10 * min + 1_000),
      post(5, "a", "cinco", 10 * min + 1_000 + 11 * min),
    ]);
    expect(groups.map((group: Group) => group.autor)).toEqual(["a", "b", "a", "a"]);
    expect(groups.map((group: Group) => group.posts.map((p) => p.seq))).toEqual([[1, 2], [3], [4], [5]]);
  });

  it("filtra por texto, autor, destinatario y ocultos", () => {
    const posts = [
      post(1, "coordinator", "revisa el parser", 0, { menciones: ["parser"] }),
      post(2, "parser", "listo: camión de cosas", 1_000),
      post(3, "verifier", "@all resumen", 2_000, { todos: true }),
    ];
    const none: Filter = { query: "", from: null, to: null, hidden: [] };
    expect(filterPosts(posts, none)).toHaveLength(3);
    // La búsqueda no distingue mayúsculas ni acentos, y mira también el autor.
    expect(filterPosts(posts, { ...none, query: "camion" })).toEqual([posts[1]]);
    expect(filterPosts(posts, { ...none, query: "PARSER" })).toEqual([posts[0], posts[1]]);
    expect(filterPosts(posts, { ...none, from: "parser" })).toEqual([posts[1]]);
    // «Para» casa si nombra al miembro o a todos.
    expect(filterPosts(posts, { ...none, to: "parser" })).toEqual([posts[0], posts[2]]);
    expect(filterPosts(posts, { ...none, to: "verifier" })).toEqual([posts[2]]);
    expect(filterPosts(posts, { ...none, hidden: ["parser"] })).toEqual([posts[0], posts[2]]);
  });

  it("trocea las menciones con la misma regla que el núcleo (tabla de la fase 3)", () => {
    const names = ["coordinator", "parser", "verifier", "lint-1", "lint-2"];
    const table: [string, string[], boolean][] = [
      ["@parser mira esto", ["parser"], false],
      ["hola @Parser, y @verifier.", ["parser", "verifier"], false],
      ["@parser @parser", ["parser"], false],
      ["escribe a correo@parser.com", [], false],
      ["@parser2 hola", [], false],
      ["(@verifier)", ["verifier"], false],
      ["@all cambia la interfaz", [], true],
      ["@lint repasad esto", ["lint-1", "lint-2"], false],
      ["@lint-2 solo tú", ["lint-2"], false],
      ["@nadie", [], false],
      ["sin menciones", [], false],
    ];
    for (const [text, nombrados, todos] of table) {
      const part = pieces(text, names, 0);
      const seen: string[] = [];
      let atAll = false;
      for (const piece of part) {
        if (piece.kind !== "mention") continue;
        if (piece.name === "all") atAll = true;
        else if (!seen.includes(piece.name)) seen.push(piece.name);
      }
      expect(seen, text).toEqual(nombrados);
      expect(atAll, text).toBe(todos);
    }
    // En detalle: la mención conserva su sitio, el grupo comparte la «@base» y lo que no nombra queda
    // como texto.
    expect(pieces("@parser mira esto", names, 0)).toEqual([
      { kind: "mention", name: "parser" },
      { kind: "text", text: " mira esto" },
    ]);
    expect(pieces("hola @Parser, y @verifier.", names, 0)).toEqual([
      { kind: "text", text: "hola " },
      { kind: "mention", name: "parser" },
      { kind: "text", text: ", y " },
      { kind: "mention", name: "verifier" },
      { kind: "text", text: "." },
    ]);
    expect(pieces("@lint repasad esto", names, 0)).toEqual([
      { kind: "mention", name: "lint-1" },
      { kind: "mention", name: "lint-2" },
      { kind: "text", text: " repasad esto" },
    ]);
  });

  it("trocea los #seq solo si están en el tablero y al principio de una palabra", () => {
    const names: string[] = [];
    expect(pieces("mira el #2 y #99", names, 2)).toEqual([
      { kind: "text", text: "mira el " },
      { kind: "seq", seq: 2 },
      { kind: "text", text: " y #99" },
    ]);
    expect(pieces("#12", names, 12)).toEqual([{ kind: "seq", seq: 12 }]);
    expect(pieces("#0 y #13", names, 12)).toEqual([{ kind: "text", text: "#0 y #13" }]);
    expect(pieces("correo#12", names, 12)).toEqual([{ kind: "text", text: "correo#12" }]);
  });

  it("el canal de un mensaje: el suyo, o main si no tiene", () => {
    expect(canalOf(post(1, "a"))).toBe("main");
    expect(canalOf(post(1, "a", "", 1000, { canal: "ui" }))).toBe("ui");
  });

  it("los mensajes de un canal: null es todo, main solo los de main", () => {
    const posts = [
      post(1, "coordinator", "en main", 0),
      post(2, "parser", "en ui", 1_000, { canal: "ui" }),
      post(3, "coordinator", "otro en main", 2_000),
      post(4, "verifier", "en core", 3_000, { canal: "core" }),
    ];
    expect(postsOfCanal(posts, null)).toEqual(posts);
    expect(postsOfCanal(posts, "main")).toEqual([posts[0], posts[2]]);
    expect(postsOfCanal(posts, "ui")).toEqual([posts[1]]);
    expect(postsOfCanal(posts, "core")).toEqual([posts[3]]);
    // Un canal sin mensajes no devuelve nada.
    expect(postsOfCanal(posts, "docs")).toEqual([]);
  });

  it("el primer sin leer pasa de los propios", () => {
    const posts = [
      post(1, "coordinator", "a", 0),
      post(2, "parser", "b", 1_000),
      post(3, "parser", "c", 2_000),
    ];
    expect(firstUnread(posts, 1, "coordinator")).toBe(2);
    expect(firstUnread(posts, 2, "coordinator")).toBe(3);
    expect(firstUnread(posts, 3, "coordinator")).toBeNull();
    expect(firstUnread(posts, 0, "parser")).toBe(1);
  });

  it("cuenta los mensajes de cada autor", () => {
    expect(postCounts([post(1, "a"), post(2, "b"), post(3, "a")])).toEqual({ a: 2, b: 1 });
    expect(postCounts([])).toEqual({});
  });

  it("diez minutos justos siguen siendo un grupo", () => {
    const groups = groupPosts([post(1, "a", "uno", 0), post(2, "a", "dos", GROUP_MS)]);
    expect(groups).toHaveLength(1);
  });
});
