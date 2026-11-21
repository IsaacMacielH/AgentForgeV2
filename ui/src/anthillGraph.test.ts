import { describe, expect, it } from "vitest";
import type { Miembro } from "./generated/Miembro";
import type { PostTablero } from "./generated/PostTablero";
import { edgeShape, edges, nodes, pillOf, stepDelays, summary } from "./anthillGraph";

const post = (
  seq: number,
  autor: string,
  texto = "",
  ms = seq * 1000,
  extra: Partial<PostTablero> = {},
): PostTablero => ({ seq, autor, texto, ms, tipo: "normal", menciones: [], todos: false, canal: null, ...extra });

const miembro = (nombre: string, extra: Partial<Miembro> = {}): Miembro => ({
  nombre,
  papel: "worker",
  conversacion: `c-${nombre}`,
  agente: "claude",
  modelo: null,
  estado: "esperando",
  despertar: "menciones",
  espera_desde: 0,
  leido_hasta: 0,
  avisado_hasta: 0,
  guardia_hasta: 0,
  ultimo_post: null,
  ultimo_post_ms: null,
  anadido_por: "coordinator",
  encargo: null,
  worktree: null,
  rama: null,
  canales: [],
  eliminado: false,
  ...extra,
});

const coordinador = (extra: Partial<Miembro> = {}): Miembro =>
  miembro("coordinator", { papel: "coordinador", conversacion: "c-coordinador", ...extra });

const NOMBRES = ["coordinator", "uno", "dos"];

describe("el grafo del hormiguero", () => {
  it("dos menciones repetidas son una arista con count 2, y pares distintos no se mezclan", () => {
    const posts = [
      post(1, "uno", "@dos hola", 0, { menciones: ["dos"] }),
      post(2, "uno", "@dos otra vez", 1_000, { menciones: ["dos"] }),
      post(3, "dos", "@coordinator listo", 2_000, { menciones: ["coordinator"] }),
    ];
    const aristas = edges(posts, NOMBRES, 3, false);
    expect(aristas).toContainEqual({ from: "uno", to: "dos", count: 2, viaAll: false });
    expect(aristas).toContainEqual({ from: "dos", to: "coordinator", count: 1, viaAll: false });
    expect(aristas).toHaveLength(2);
  });

  it("una arista en cada sentido son dos, y las que pasan de upTo no cuentan", () => {
    const posts = [
      post(1, "uno", "@dos hola", 0, { menciones: ["dos"] }),
      post(2, "dos", "@uno listo", 1_000, { menciones: ["uno"] }),
      post(3, "dos", "@uno más", 2_000, { menciones: ["uno"] }),
    ];
    expect(edges(posts, NOMBRES, 1, false)).toEqual([{ from: "uno", to: "dos", count: 1, viaAll: false }]);
    const aristas = edges(posts, NOMBRES, 3, false);
    expect(aristas).toContainEqual({ from: "uno", to: "dos", count: 1, viaAll: false });
    expect(aristas).toContainEqual({ from: "dos", to: "uno", count: 2, viaAll: false });
  });

  it("un encargo nombra a su worker aunque llegue sin menciones", () => {
    // El núcleo publica el encargo antes de dar de alta al worker: llega sin menciones.
    const posts = [post(1, "coordinator", "@uno haz esto", 0, { tipo: "encargo" })];
    expect(edges(posts, NOMBRES, 1, false)).toEqual([
      { from: "coordinator", to: "uno", count: 1, viaAll: false },
    ]);
  });

  it("un mensaje @all plegado no crea aristas, y desplegado crea una viaAll hacia cada uno de los demás", () => {
    const posts = [post(1, "coordinator", "@all ojo", 0, { todos: true })];
    expect(edges(posts, NOMBRES, 1, false)).toEqual([]);
    const aristas = edges(posts, NOMBRES, 1, true);
    expect(aristas).toEqual([
      { from: "coordinator", to: "uno", count: 1, viaAll: true },
      { from: "coordinator", to: "dos", count: 1, viaAll: true },
    ]);
  });

  it("dos @all repetidos hacia el mismo par son una arista viaAll con count 2", () => {
    const posts = [
      post(1, "uno", "@all ojo", 0, { todos: true }),
      post(2, "uno", "@all otra vez", 1_000, { todos: true }),
    ];
    expect(edges(posts, NOMBRES, 2, true)).toEqual([
      { from: "uno", to: "coordinator", count: 2, viaAll: true },
      { from: "uno", to: "dos", count: 2, viaAll: true },
    ]);
  });

  it("los nodos van en un círculo, el coordinador arriba y el monitor y el narrador fuera", () => {
    const miembros = [
      coordinador(),
      miembro("uno"),
      miembro("dos"),
      miembro("monitor", { papel: "monitor", conversacion: null }),
      miembro("narrator", { papel: "narrador", conversacion: "c-narrator" }),
    ];
    const lista = nodes(miembros, [], 0, false, [], 360, 500);
    expect(lista.map((n) => n.name)).toEqual(["coordinator", "uno", "dos"]);
    // Centro (180, 250), radio 0.38 * 360 = 136.8: el primero arriba, los demás en orden.
    expect(lista[0].x).toBeCloseTo(180, 5);
    expect(lista[0].y).toBeCloseTo(250 - 136.8, 5);
    const paso = (2 * Math.PI) / 3;
    expect(lista[1].x).toBeCloseTo(180 + 136.8 * Math.cos(-Math.PI / 2 + paso), 5);
    expect(lista[1].y).toBeCloseTo(250 + 136.8 * Math.sin(-Math.PI / 2 + paso), 5);
    expect(lista[2].x).toBeCloseTo(180 + 136.8 * Math.cos(-Math.PI / 2 + 2 * paso), 5);
    expect(lista[2].y).toBeCloseTo(250 + 136.8 * Math.sin(-Math.PI / 2 + 2 * paso), 5);
  });

  it("con un solo nodo, arriba del todo; sin ninguno, nada", () => {
    const solo = nodes([coordinador()], [], 0, false, [], 200, 300);
    expect(solo).toHaveLength(1);
    expect(solo[0].x).toBeCloseTo(100, 5);
    expect(solo[0].y).toBeCloseTo(300 / 2 - 0.38 * 200, 5);
    expect(nodes([], [], 0, false, [], 200, 300)).toEqual([]);
  });

  it("allCount y loose cuentan hasta upTo, y un encargo con mención no es suelto", () => {
    const posts = [
      post(1, "coordinator", "@uno haz esto", 0, { tipo: "encargo" }),
      post(2, "uno", "aviso general", 1_000, { todos: true }),
      post(3, "coordinator", "un mensaje al aire", 2_000),
      post(4, "dos", "@coordinator listo", 3_000, { menciones: ["coordinator"] }),
    ];
    const miembros = [coordinador(), miembro("uno"), miembro("dos")];
    const lista = nodes(miembros, posts, 4, false, [], 360, 500);
    const byName = new Map(lista.map((n) => [n.name, n]));
    expect(byName.get("coordinator")).toMatchObject({ allCount: 0, loose: 1 });
    expect(byName.get("uno")).toMatchObject({ allCount: 1, loose: 0 });
    expect(byName.get("dos")).toMatchObject({ allCount: 0, loose: 0 });
    // Con upTo en 3, el mensaje 4 de dos todavía no cuenta.
    const corto = nodes(miembros, posts, 3, false, [], 360, 500);
    expect(corto.map((n) => [n.name, n.allCount, n.loose])).toEqual([
      ["coordinator", 0, 1],
      ["uno", 1, 0],
      ["dos", 0, 0],
    ]);
  });

  it("ocultar inactivos quita a los eliminados y a quienes no publicaron ni fueron nombrados, salvo keep", () => {
    const posts = [
      post(1, "coordinator", "@uno haz esto", 0, { tipo: "encargo" }),
      post(2, "dos", "un mensaje al aire", 1_000),
    ];
    const miembros = [
      coordinador(),
      miembro("uno", { estado: "eliminado", eliminado: true }),
      miembro("dos"),
      miembro("tres"),
      miembro("monitor", { papel: "monitor", conversacion: null }),
    ];
    // Sin ocultar: todos menos el monitor.
    expect(nodes(miembros, posts, 2, false, [], 360, 500).map((n) => n.name)).toEqual([
      "coordinator",
      "uno",
      "dos",
      "tres",
    ]);
    // Ocultando: fuera el eliminado (aunque su encargo lo nombre) y tres, que no publicó ni fue
    // nombrado. El coordinador se salva porque lo pasa el tablero en keep.
    expect(nodes(miembros, posts, 2, true, ["coordinator"], 360, 500).map((n) => n.name)).toEqual([
      "coordinator",
      "dos",
    ]);
    // Sin keep: el coordinador se queda porque publicó el encargo; tres, que no publicó ni fue
    // nombrado, se oculta.
    expect(nodes(miembros, posts, 2, true, [], 360, 500).map((n) => n.name)).toEqual(["coordinator", "dos"]);
    // keep salva tanto a quien no hizo nada (tres) como a un eliminado (uno).
    expect(nodes(miembros, posts, 2, true, ["tres", "uno"], 360, 500).map((n) => n.name)).toEqual([
      "coordinator",
      "uno",
      "dos",
      "tres",
    ]);
  });

  it("el ritmo uniforme espera 700 / speed en cada paso", () => {
    const posts = [post(1, "a", "", 0), post(2, "a", "", 60_000), post(3, "a", "", 120_000)];
    expect(stepDelays(posts, "even", 1)).toEqual([700, 700]);
    expect(stepDelays(posts, "even", 2)).toEqual([350, 350]);
    expect(stepDelays(posts, "even", 4)).toEqual([175, 175]);
    expect(stepDelays([], "even", 1)).toEqual([]);
    expect(stepDelays([post(1, "a", "", 0)], "even", 1)).toEqual([]);
  });

  it("el ritmo real reparte la diferencia de ms, acotada entre 150 y 3000 y dividida por la velocidad", () => {
    const posts = [
      post(1, "a", "", 0),
      post(2, "a", "", 100), // 100 ms: por debajo del mínimo
      post(3, "a", "", 3_000), // 2.9 s: dentro
      post(4, "a", "", 300_000), // 297 s: por encima del máximo
    ];
    expect(stepDelays(posts, "real", 1)).toEqual([150, 2900, 3000]);
    expect(stepDelays(posts, "real", 2)).toEqual([150, 1450, 3000]);
    expect(stepDelays(posts, "real", 4)).toEqual([150, 725, 3000]);
  });

  it("el resumen cuenta los mensajes y el tiempo entre el primero y el último", () => {
    expect(summary([])).toBe("Sin mensajes todavía");
    expect(summary([post(1, "a", "hola", 0)])).toBe("1 mensaje");
    const seis = [
      post(1, "a", "", 0),
      post(2, "b", "", 30_000),
      post(3, "c", "", 61_000),
      post(4, "a", "", 90_000),
      post(5, "b", "", 120_000),
      post(6, "c", "", 169_000),
    ];
    expect(summary(seis)).toBe("6 mensajes en 2 min 49 s");
    expect(summary([post(1, "a", "", 0), post(2, "b", "", 49_000)])).toBe("2 mensajes en 49 s");
    const hora = [
      post(1, "a", "", 0),
      post(2, "b", "", 3_600_000),
      post(3, "c", "", 3_900_000),
    ];
    expect(summary(hora)).toBe("3 mensajes en 1 h 5 min");
  });

  it("la píldora de un nombre crece con él y no baja de un mínimo", () => {
    expect(pillOf("w").w).toBe(48);
    expect(pillOf("w-1").w).toBe(56);
    expect(pillOf("w-1").h).toBe(24);
    expect(pillOf("coordinator").w).toBeGreaterThan(pillOf("uno").w);
  });

  it("la arista nace y muere en el borde de las píldoras, con la flecha en la de destino", () => {
    // De (100, 100) a (100, 300): hacia abajo, cuya izquierda en pantalla es el este (x mayor).
    const forma = edgeShape({ name: "uno", x: 100, y: 100 }, { name: "dos", x: 100, y: 300 });
    const mitad = { w: pillOf("uno").w / 2, h: pillOf("uno").h / 2 };
    // El punto de control visible está fuera de ambas píldoras.
    expect(forma.d).toMatch(/^M /);
    // La flecha apoya su punta en el borde superior de la píldora de dos (y = 300 - 12).
    const punta = forma.arrow.match(/^M ([\d.]+) ([\d.]+) L/);
    expect(punta).not.toBeNull();
    expect(Number(punta![1])).toBeGreaterThan(100);
    expect(Number(punta![1])).toBeLessThan(100 + mitad.w);
    expect(Number(punta![2])).toBeGreaterThanOrEqual(288);
    expect(Number(punta![2])).toBeLessThanOrEqual(289);
    // El número va entre los dos, combado a la izquierda del recorrido (x mayor).
    expect(forma.at.y).toBeGreaterThan(112);
    expect(forma.at.y).toBeLessThan(288);
    expect(forma.at.x).toBeGreaterThan(100);
  });

  it("dos aristas en sentidos opuestos se comban a lados contrarios y no se tapan", () => {
    const ida = edgeShape({ name: "uno", x: 100, y: 100 }, { name: "dos", x: 300, y: 100 });
    const vuelta = edgeShape({ name: "dos", x: 300, y: 100 }, { name: "uno", x: 100, y: 100 });
    // Yendo al este, la izquierda es el norte (y menor); yendo al oeste, el sur.
    expect(ida.at.y).toBeLessThan(100);
    expect(vuelta.at.y).toBeGreaterThan(100);
  });

  it("con las dos píldoras encima no cabe curva: no se pinta nada", () => {
    const forma = edgeShape({ name: coordinador().nombre, x: 100, y: 100 }, { name: "dos", x: 100, y: 100 });
    expect(forma.d).toBe("");
    expect(forma.arrow).toBe("");
  });
});
