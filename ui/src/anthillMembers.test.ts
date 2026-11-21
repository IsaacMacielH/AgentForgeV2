import { describe, expect, it } from "vitest";
import type { Hormiguero } from "./generated/Hormiguero";
import type { Miembro } from "./generated/Miembro";
import type { PostTablero } from "./generated/PostTablero";
import type { Parte } from "./generated/Parte";
import type { Thread } from "./store";
import {
  briefOf,
  channelsLabel,
  doingNow,
  entryCount,
  lastPostOf,
  liveCount,
  needsYou,
  searchEntries,
  searchMembers,
  type Sections,
  sections,
  stateLabel,
} from "./anthillMembers";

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

const hormiguero = (miembros: Miembro[], extra: Partial<Hormiguero> = {}): Hormiguero => ({
  id: "c-coordinador",
  coordinador: "c-coordinador",
  titulo: "prueba",
  miembros,
  canales: [],
  cabeza: 3,
  terminado: false,
  vista: null,
  creado_ms: 0,
  ...extra,
});

describe("los miembros de un hormiguero", () => {
  it("needsYou: el coordinador al día, sin trabajar nadie y sin terminar", () => {
    const h = hormiguero([coordinador({ leido_hasta: 3 }), miembro("lento"), miembro("rapido")]);
    expect(needsYou(h)).toBe(true);
  });

  it("needsYou no con el hormiguero terminado", () => {
    const h = hormiguero([coordinador({ leido_hasta: 3 }), miembro("lento")], { terminado: true });
    expect(needsYou(h)).toBe(false);
  });

  it("needsYou no si el coordinador está trabajando", () => {
    const h = hormiguero([coordinador({ leido_hasta: 3, estado: "trabajando" }), miembro("lento")]);
    expect(needsYou(h)).toBe(false);
  });

  it("needsYou no si al coordinador le queda por leer", () => {
    const h = hormiguero([coordinador({ leido_hasta: 2 }), miembro("lento")], { cabeza: 3 });
    expect(needsYou(h)).toBe(false);
  });

  it("needsYou no si algún worker está trabajando, aunque el coordinador esté al día", () => {
    const h = hormiguero([coordinador({ leido_hasta: 3 }), miembro("lento", { estado: "trabajando" })]);
    expect(needsYou(h)).toBe(false);
  });

  it("las secciones en marcha reparten por estado y ordenan alfabético", () => {
    const h = hormiguero([
      coordinador(),
      miembro("zape", { estado: "trabajando" }),
      miembro("lento", { estado: "trabajando" }),
      miembro("parado", { estado: "detenido" }),
      miembro("avisa", { despertar: "cualquiera" }),
    ]);
    const sec: Sections = sections(h);
    expect(sec.coordinator.nombre).toBe("coordinator");
    expect(sec.active.map((e) => e.miembro.nombre)).toEqual(["lento", "zape"]);
    expect(sec.active.every((e) => e.ayudantes.length === 0)).toBe(true);
    expect(sec.standingBy.map((e) => e.miembro.nombre)).toEqual(["avisa", "parado"]);
    expect(sec.team).toEqual([]);
    expect(sec.retired).toEqual([]);
  });

  it("los miembros en cola van en activos, debajo de los que trabajan (AH-26)", () => {
    const h = hormiguero([
      coordinador(),
      miembro("ana", { estado: "en_cola" }),
      miembro("zape", { estado: "trabajando" }),
    ]);
    expect(sections(h).active.map((e) => e.miembro.nombre)).toEqual(["zape", "ana"]);
    expect(sections(h).standingBy).toEqual([]);
  });

  it("needsYou no si un worker está en cola (AH-26)", () => {
    const h = hormiguero([coordinador({ leido_hasta: 3 }), miembro("lento", { estado: "en_cola" })]);
    expect(needsYou(h)).toBe(false);
  });

  it("terminado, los vivos van a EQUIPO y no hay activos ni en espera", () => {
    const h = hormiguero(
      [coordinador(), miembro("zape", { estado: "trabajando" }), miembro("lento", { estado: "detenido" })],
      { terminado: true },
    );
    const sec = sections(h);
    expect(sec.active).toEqual([]);
    expect(sec.standingBy).toEqual([]);
    expect(sec.team.map((e) => e.miembro.nombre)).toEqual(["lento", "zape"]);
  });

  it("los eliminados van a RETIRADOS aunque el hormiguero termine", () => {
    const h = hormiguero([coordinador(), miembro("rapido", { eliminado: true, estado: "eliminado" }), miembro("lento")]);
    const sec = sections(h);
    expect(sec.standingBy.map((e) => e.miembro.nombre)).toEqual(["lento"]);
    expect(sec.retired.map((m) => m.nombre)).toEqual(["rapido"]);
    const fin = sections({ ...h, terminado: true });
    expect(fin.team.map((e) => e.miembro.nombre)).toEqual(["lento"]);
    expect(fin.retired.map((m) => m.nombre)).toEqual(["rapido"]);
  });

  it("el monitor no entra en ninguna sección ni cuenta", () => {
    const h = hormiguero([
      coordinador(),
      miembro("monitor", { papel: "monitor", conversacion: null }),
      miembro("lento"),
    ]);
    const sec = sections(h);
    const nombres = [
      ...[...sec.active, ...sec.standingBy, ...sec.team].flatMap((e) => [e.miembro, ...e.ayudantes]),
      ...sec.retired,
    ].map((m) => m.nombre);
    expect(nombres).toEqual(["lento"]);
    expect(liveCount(h)).toBe(2);
  });

  it("el narrador tampoco sale ni cuenta: lo añade el motor, no el coordinador", () => {
    const h = hormiguero([
      coordinador(),
      miembro("narrator", { papel: "narrador", conversacion: "c-narrator" }),
      miembro("lento"),
    ]);
    const sec = sections(h);
    const nombres = [
      ...[...sec.active, ...sec.standingBy, ...sec.team].flatMap((e) => [e.miembro, ...e.ayudantes]),
      ...sec.retired,
    ].map((m) => m.nombre);
    expect(nombres).toEqual(["lento"]);
    expect(liveCount(h)).toBe(2);
  });

  it("los ayudantes van bajo su worker, en la sección del estado de él", () => {
    const h = hormiguero([
      coordinador(),
      miembro("parser", { estado: "trabajando" }),
      miembro("ayuda", { anadido_por: "parser" }),
      miembro("colg", { anadido_por: "parser", estado: "trabajando" }),
      miembro("solo"),
    ]);
    const sec = sections(h);
    expect(sec.active.map((e) => e.miembro.nombre)).toEqual(["parser"]);
    expect(sec.active[0].ayudantes.map((m) => m.nombre)).toEqual(["ayuda", "colg"]);
    // El que espera suelto no arrastra a nadie.
    expect(sec.standingBy.map((e) => e.miembro.nombre)).toEqual(["solo"]);
    expect(sec.standingBy[0].ayudantes).toEqual([]);
    expect(entryCount(sec.active)).toBe(3);
  });

  it("un ayudante cuyo worker se retiró va suelto, por su propio estado", () => {
    const h = hormiguero([
      coordinador(),
      miembro("parser", { eliminado: true, estado: "eliminado" }),
      miembro("ayuda", { anadido_por: "parser" }),
    ]);
    const sec = sections(h);
    expect(sec.retired.map((m) => m.nombre)).toEqual(["parser"]);
    expect(sec.standingBy.map((e) => e.miembro.nombre)).toEqual(["ayuda"]);
    expect(sec.standingBy[0].ayudantes).toEqual([]);
  });

  it("terminado, los ayudantes siguen bajo su worker en EQUIPO", () => {
    const h = hormiguero(
      [coordinador(), miembro("parser"), miembro("ayuda", { anadido_por: "parser" })],
      { terminado: true },
    );
    const sec = sections(h);
    expect(sec.team.map((e) => e.miembro.nombre)).toEqual(["parser"]);
    expect(sec.team[0].ayudantes.map((m) => m.nombre)).toEqual(["ayuda"]);
    expect(entryCount(sec.team)).toBe(2);
  });

  it("el buscador enseña el grupo entero si casa el worker o cualquier ayudante", () => {
    const h = hormiguero([coordinador(), miembro("parser"), miembro("ayuda", { anadido_por: "parser" })]);
    const sec = sections(h);
    expect(searchEntries(sec.standingBy, "").map((e) => e.miembro.nombre)).toEqual(["parser"]);
    expect(searchEntries(sec.standingBy, "ayud").map((e) => e.miembro.nombre)).toEqual(["parser"]);
    expect(searchEntries(sec.standingBy, "ayud")[0].ayudantes.map((m) => m.nombre)).toEqual(["ayuda"]);
    expect(searchEntries(sec.standingBy, "parser")).toHaveLength(1);
    expect(searchEntries(sec.standingBy, "nadie")).toEqual([]);
  });

  it("la etiqueta de cada estado, con la forma de despertar si espera", () => {
    expect(stateLabel(miembro("a", { estado: "trabajando" }))).toBe("Trabajando");
    expect(stateLabel(miembro("a", { estado: "esperando", despertar: "menciones" }))).toBe(
      "Espera a que lo nombren",
    );
    expect(stateLabel(miembro("a", { estado: "esperando", despertar: "cualquiera" }))).toBe(
      "Espera cualquier mensaje",
    );
    expect(stateLabel(miembro("a", { estado: "en_cola" }))).toBe(
      "En cola: espera a que se libere su carpeta",
    );
    expect(stateLabel(miembro("a", { estado: "detenido" }))).toBe("Detenido: un mensaje que lo nombre lo reanuda");
    expect(stateLabel(miembro("a", { estado: "eliminado" }))).toBe("Retirado");
  });

  it("el número de la pestaña cuenta a los vivos que no son el monitor", () => {
    expect(liveCount(hormiguero([coordinador()]))).toBe(1);
    expect(
      liveCount(hormiguero([coordinador(), miembro("lento"), miembro("rapido", { eliminado: true })])),
    ).toBe(2);
  });

  it("el buscador casa por nombre, sin mayúsculas ni acentos", () => {
    const lista = [coordinador(), miembro("parser"), miembro("verifier")];
    expect(searchMembers(lista, "")).toHaveLength(3);
    expect(searchMembers(lista, "PARS")).toEqual([lista[1]]);
    expect(searchMembers(lista, " COORD ")).toEqual([lista[0]]);
    expect(searchMembers(lista, "nadie")).toEqual([]);
  });

  it("los canales de un miembro, como se pintan, y null sin ellos", () => {
    expect(channelsLabel(miembro("a"))).toBeNull();
    expect(channelsLabel(miembro("a", { canales: ["ui"] }))).toBe("#ui");
    expect(channelsLabel(miembro("a", { canales: ["ui", "core"] }))).toBe("#ui · #core");
    // Un eliminado sigue con los suyos.
    expect(channelsLabel(miembro("a", { canales: ["ui"], eliminado: true, estado: "eliminado" }))).toBe("#ui");
  });

  it("el último mensaje de un autor es el de más seq, y nada sin publicar", () => {
    const post = (seq: number, autor: string, texto = ""): PostTablero => ({
      seq,
      autor,
      texto,
      ms: seq,
      tipo: "normal",
      menciones: [],
      todos: false,
      canal: null,
    });
    const posts = [post(1, "coordinator", "uno"), post(2, "lento", "suyo"), post(3, "coordinator", "dos")];
    expect(lastPostOf(posts, "coordinator")?.texto).toBe("dos");
    expect(lastPostOf(posts, "nadie")).toBeNull();
  });

  it("el encargo sale sin el «@nombre » inicial, y nada sin encargo o sin tablero", () => {
    const post = (seq: number, autor: string, texto: string, tipo: "normal" | "encargo" = "normal"): PostTablero => ({
      seq,
      autor,
      texto,
      ms: seq,
      tipo,
      menciones: [],
      todos: false,
      canal: null,
    });
    const posts = [
      post(1, "coordinator", "@lento calla espera 4000", "encargo"),
      post(2, "coordinator", "sin marca"),
    ];
    expect(briefOf(posts, miembro("lento", { encargo: 1 }))).toBe("calla espera 4000");
    expect(briefOf(posts, miembro("lento", { encargo: 2 }))).toBe("sin marca");
    expect(briefOf(posts, miembro("lento", { encargo: null }))).toBeNull();
    expect(briefOf(posts, miembro("lento", { encargo: 9 }))).toBeNull();
  });

  it("lo que hace ahora es su última llamada sin acabar, y nada sin hilo o sin llamadas", () => {
    const llamada = (id: string, ok: boolean | null): Parte => ({
      tipo: "tool_call",
      id,
      herramienta: "read",
      titulo: `Leyendo ${id}`,
      entrada: "{}",
      salida: ok === null ? null : "ok",
      aprobacion: "permitida",
      ok,
    });
    const texto = (t: string): Parte => ({ tipo: "text", texto: t });
    const thread: Thread = {
      hasMore: false,
      messages: [
        {
          id: "m1",
          parent_id: null,
          autor: { tipo: "agente", proveedor: "claude", modelo: "sonnet" },
          partes: [texto("a")],
          creado_ms: 0,
          uso: null,
        },
        {
          id: "m2",
          parent_id: null,
          autor: { tipo: "agente", proveedor: "claude", modelo: "sonnet" },
          partes: [llamada("uno", true), llamada("dos", null)],
          creado_ms: 1,
          uso: null,
        },
      ],
    };
    expect(doingNow(thread)).toBe("Leyendo dos");
    expect(doingNow(undefined)).toBeNull();
    expect(doingNow({ hasMore: false, messages: thread.messages.slice(0, 1) })).toBeNull();
  });
});
