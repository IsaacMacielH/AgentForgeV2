import { describe, expect, it } from "vitest";
import {
  anthillAnchor,
  hasLiveWorkers,
  isAnthillTool,
  makeDefault,
  modeLabel,
  modelKey,
  pickModel,
  runningLine,
  sameModel,
  stripAnthill,
  toggleModel,
  toggleNarrador,
  toolLabel,
  workerOf,
  workerTitle,
} from "./anthill";
import type { EquipoAnthill } from "./generated/EquipoAnthill";
import type { Hormiguero } from "./generated/Hormiguero";
import type { Miembro } from "./generated/Miembro";
import type { ModeloWorker } from "./generated/ModeloWorker";
import type { ToolPart } from "./rows";
import type { ShownRow } from "./turns";

const modelo = (agente: string, m: string | null = null): ModeloWorker => ({
  agente,
  modelo: m,
  esfuerzo: null,
});

/** Un equipo de hormiguero con sus modelos y, si lo hay, su narrador. */
const equipo = (modelos: ModeloWorker[], narrador: ModeloWorker | null = null): EquipoAnthill => ({
  modelos,
  narrador,
});

describe("los modelos de worker de un hormiguero", () => {
  it("se escriben como en el núcleo, agente:modelo o solo el agente", () => {
    expect(modelKey(modelo("claude", "sonnet"))).toBe("claude:sonnet");
    expect(modelKey(modelo("codex"))).toBe("codex");
  });

  it("un modelo con barra y dos puntos se conserva entero", () => {
    expect(modelKey(modelo("openrouter", "provider/model:free"))).toBe("openrouter:provider/model:free");
    expect(sameModel(modelo("openrouter", "provider/model:free"), modelo("openrouter", "provider/model:free"))).toBe(
      true,
    );
    expect(sameModel(modelo("openrouter", "provider/model:free"), modelo("openrouter", "provider/model"))).toBe(false);
  });

  it("la misma CLI con otro modelo no es el mismo", () => {
    expect(sameModel(modelo("claude", "sonnet"), modelo("claude", "opus"))).toBe(false);
    expect(sameModel(modelo("claude"), modelo("codex"))).toBe(false);
    expect(sameModel(modelo("claude", "sonnet"), modelo("claude", "sonnet"))).toBe(true);
  });

  it("marcar añade al final y desmarcar quita", () => {
    const lista = [modelo("claude", "sonnet")];
    expect(toggleModel(lista, modelo("codex"))).toEqual([modelo("claude", "sonnet"), modelo("codex")]);
    expect(toggleModel(lista, modelo("claude", "sonnet"))).toEqual([]);
  });

  it("usar por defecto lo pone el primero, esté o no en la lista", () => {
    const lista = [modelo("claude", "sonnet"), modelo("codex"), modelo("claude", "opus")];
    expect(makeDefault(lista, modelo("claude", "opus"))).toEqual([
      modelo("claude", "opus"),
      modelo("claude", "sonnet"),
      modelo("codex"),
    ]);
    expect(makeDefault(lista, modelo("claude", "haiku"))[0]).toEqual(modelo("claude", "haiku"));
  });

  it("marcar conserva al narrador y desmarcar su modelo lo apaga", () => {
    const conNarrador = equipo([modelo("claude", "sonnet"), modelo("codex")], modelo("claude", "sonnet"));
    expect(pickModel(conNarrador, modelo("claude", "opus")).narrador).toEqual(modelo("claude", "sonnet"));
    expect(pickModel(conNarrador, modelo("codex")).narrador).toEqual(modelo("claude", "sonnet"));
    expect(pickModel(conNarrador, modelo("claude", "sonnet"))).toEqual(equipo([modelo("codex")]));
  });

  it("encender el narrador sin elegir toma el primero marcado; apagar lo quita", () => {
    expect(toggleNarrador(equipo([]))).toEqual(equipo([]));
    expect(toggleNarrador(equipo([modelo("claude", "sonnet")]))).toEqual(
      equipo([modelo("claude", "sonnet")], modelo("claude", "sonnet")),
    );
    expect(toggleNarrador(equipo([modelo("claude", "sonnet")], modelo("claude", "sonnet"))).narrador).toBeNull();
  });

  it("el botón dice la forma y lo que lleva", () => {
    expect(modeLabel("directo", 3, 2)).toBe("Directo");
    expect(modeLabel("orquestar", 3, 2)).toBe("Orquestar · 3 roles");
    expect(modeLabel("orquestar", 1, 0)).toBe("Orquestar · 1 rol");
    expect(modeLabel("anthill", 3, 2)).toBe("Anthill · 2 modelos");
    expect(modeLabel("anthill", 3, 1)).toBe("Anthill · 1 modelo");
  });

  it("la orden /anthill devuelve la tarea sin el prefijo", () => {
    expect(stripAnthill("/anthill haz x")).toBe("haz x");
    expect(stripAnthill("/anthill\nhaz x")).toBe("haz x");
    expect(stripAnthill("/anthill")).toBe("");
  });

  it("/anthillx y lo que no empieza por la orden no lo son", () => {
    expect(stripAnthill("/anthillx haz x")).toBeNull();
    expect(stripAnthill("haz /anthill x")).toBeNull();
    expect(stripAnthill("/otro haz x")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// El hilo y la barra lateral (AH-14)
// ---------------------------------------------------------------------------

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

const enjambre = (...miembros: Miembro[]): Hormiguero => ({
  id: "h1",
  coordinador: "h1",
  titulo: "prueba",
  miembros: [miembro("coordinator", { papel: "coordinador", conversacion: "h1" }), ...miembros],
  canales: [],
  cabeza: 0,
  terminado: false,
  vista: null,
  creado_ms: 0,
});

describe("isAnthillTool", () => {
  it("acepta las herramientas de Anthill con el prefijo del servidor de cada CLI", () => {
    for (const base of ["anthill", "post_message", "read_board", "anthill_wait", "publish_view"]) {
      expect(isAnthillTool(base)).toBe(true);
      expect(isAnthillTool(`mcp__agentforge__${base}`)).toBe(true);
      expect(isAnthillTool(`agentforge_${base}`)).toBe(true);
      expect(isAnthillTool(`agentforge.${base}`)).toBe(true);
    }
  });

  it("no acepta lo que no es de Anthill ni lo de otro servidor", () => {
    expect(isAnthillTool("mcp__agentforge__delegate_task")).toBe(false);
    expect(isAnthillTool("mcp__agentforge__approve")).toBe(false);
    expect(isAnthillTool("mcp__slack__post_message")).toBe(false);
    expect(isAnthillTool("Bash")).toBe(false);
    expect(isAnthillTool("my_anthill")).toBe(false);
    expect(isAnthillTool("mcp__agentforge__anthill_status")).toBe(false);
  });
});

describe("toolLabel", () => {
  const call = (action: string, extra: Record<string, unknown> = {}) => ({ action, ...extra });

  it("dice qué hizo cada acción de anthill", () => {
    expect(toolLabel("anthill", call("add", { name: "parser", brief: "x" }), null)).toBe("Añadió a @parser");
    expect(toolLabel("anthill", call("kill", { name: "parser" }), null)).toBe("Retiró a @parser");
    expect(toolLabel("anthill", call("status"), null)).toBe("Miró el estado del enjambre");
    expect(toolLabel("anthill", call("models"), null)).toBe("Miró los modelos disponibles");
    expect(toolLabel("anthill", call("title", { title: "Parser nuevo" }), null)).toBe("Tituló el enjambre: Parser nuevo");
    expect(toolLabel("anthill", call("model", { name: "parser", model: "claude:opus" }), null)).toBe(
      "Cambió a @parser a claude:opus",
    );
  });

  it("un grupo dice cuántos workers añade, por copias o por trozos", () => {
    expect(toolLabel("anthill", call("add", { name: "lint", n: 3 }), null)).toBe("Añadió a @lint (3)");
    expect(toolLabel("anthill", call("add", { name: "lint", tasks: ["a", "b"] }), null)).toBe("Añadió a @lint (2)");
    expect(toolLabel("anthill", call("add", { name: "lint", n: 1 }), null)).toBe("Añadió a @lint");
  });

  it("lee la entrada tal como llega en la parte, como JSON", () => {
    expect(toolLabel("mcp__agentforge__anthill", JSON.stringify(call("add", { name: "uno" })), null)).toBe(
      "Añadió a @uno",
    );
    expect(toolLabel("mcp__agentforge__anthill", "no es JSON", null)).toBe("Usó Anthill");
  });

  it("post_message saca el seq del resultado", () => {
    expect(toolLabel("post_message", { text: "hola" }, '{"status":"posted","seq":7}')).toBe("Publicó #7 en el tablero");
    expect(toolLabel("post_message", { text: "hola" }, null)).toBe("Publica en el tablero");
  });

  it("read_board distingue leer el tablero de mirar quién hay", () => {
    expect(toolLabel("read_board", { since: 0 }, null)).toBe("Leyó el tablero");
    expect(toolLabel("read_board", { status: true }, null)).toBe("Miró quién hay");
    expect(toolLabel("read_board", { status: false }, null)).toBe("Leyó el tablero");
  });

  it("anthill_wait dice que espera, aunque responda una frase", () => {
    expect(toolLabel("anthill_wait", { since: 3 }, "Aparcado: termina tu turno.")).toBe("Espera en el tablero");
  });

  it("cada acción de canales dice lo que hizo, con su canal y a quién", () => {
    expect(toolLabel("anthill", call("channel", { op: "create", channel: "ui", topic: "la interfaz" }), null)).toBe(
      "Creó el canal #ui",
    );
    expect(toolLabel("anthill", call("channel", { op: "subscribe", channel: "ui", name: "parser" }), null)).toBe(
      "Apuntó a @parser a #ui",
    );
    expect(toolLabel("anthill", call("channel", { op: "subscribe", channel: "ui" }), null)).toBe("Se apuntó a #ui");
    expect(toolLabel("anthill", call("channel", { op: "unsubscribe", channel: "ui", name: "parser" }), null)).toBe(
      "Sacó a @parser de #ui",
    );
    expect(toolLabel("anthill", call("channel", { op: "unsubscribe", channel: "ui" }), null)).toBe("Salió de #ui");
    expect(toolLabel("anthill", call("channel", { op: "archive", channel: "ui" }), null)).toBe("Archivó #ui");
    expect(toolLabel("anthill", call("channel", { op: "list" }), null)).toBe("Miró los canales");
  });

  it("publish_view dice que publicó el resumen, y saca el seq del resultado", () => {
    expect(toolLabel("publish_view", { view: "{}" }, '{"status":"published","until_seq":12}')).toBe(
      "Publicó el resumen",
    );
    expect(toolLabel("mcp__agentforge__publish_view", "{}", null)).toBe("Publicó el resumen");
  });

  it("un resultado de error añade «rechazado»", () => {
    expect(toolLabel("anthill", call("add", { name: "parser" }), "No puedes añadir más workers.")).toBe(
      "Añadió a @parser (rechazado)",
    );
    expect(toolLabel("post_message", { text: "x" }, "El mensaje es demasiado largo.")).toBe(
      "Publica en el tablero (rechazado)",
    );
    expect(toolLabel("anthill", call("add", { name: "parser" }), '{"status":"added"}')).toBe("Añadió a @parser");
  });

  it("sin nombre o sin título no se inventa nada", () => {
    expect(toolLabel("anthill", call("add"), null)).toBe("Añadió un worker");
    expect(toolLabel("anthill", call("kill"), null)).toBe("Retiró a un worker");
    expect(toolLabel("anthill", call("title"), null)).toBe("Tituló el enjambre");
    expect(toolLabel("anthill", call("model", { name: "parser" }), null)).toBe("Cambió el modelo de @parser");
    expect(toolLabel("anthill", {}, null)).toBe("Usó Anthill");
  });
});

describe("runningLine", () => {
  it("cuenta los workers que trabajan, en singular y plural", () => {
    const uno = enjambre(miembro("a", { estado: "trabajando" }), miembro("b"));
    const dos = enjambre(miembro("a", { estado: "trabajando" }), miembro("b", { estado: "trabajando" }));
    expect(runningLine(uno)).toBe("1 worker trabajando");
    expect(runningLine(dos)).toBe("2 workers trabajando");
  });

  it("es null si ninguno trabaja; el coordinador no cuenta ni un retirado", () => {
    expect(runningLine(enjambre(miembro("a")))).toBeNull();
    expect(runningLine(enjambre())).toBeNull();
    expect(runningLine(enjambre(miembro("a", { estado: "trabajando", eliminado: true })))).toBeNull();
    const h = enjambre();
    h.miembros[0] = { ...h.miembros[0], estado: "trabajando" };
    expect(runningLine(h)).toBeNull();
  });
});

describe("workerTitle y hasLiveWorkers", () => {
  const h = enjambre(
    miembro("parser"),
    miembro("narrator", { papel: "narrador" }),
    miembro("viejo", { eliminado: true, estado: "eliminado" }),
  );

  it("titula la conversación de un worker, también la de uno retirado", () => {
    expect(workerTitle(h, "c-parser")).toBe("Anthill · parser");
    expect(workerTitle(h, "c-viejo")).toBe("Anthill · viejo");
    expect(workerOf(h, "c-viejo")?.eliminado).toBe(true);
  });

  it("el narrador también cuelga con su título, pero no cuenta como worker", () => {
    expect(workerTitle(h, "c-narrator")).toBe("Anthill · narrator");
    expect(workerOf(h, "c-narrator")?.papel).toBe("narrador");
    // Narrador trabajando: sigue sin haber workers en marcha.
    const activo = enjambre(miembro("narrator", { papel: "narrador", estado: "trabajando" }));
    expect(runningLine(activo)).toBeNull();
    expect(hasLiveWorkers(activo)).toBe(false);
  });

  it("es null para el coordinador y para una conversación ajena", () => {
    expect(workerTitle(h, "h1")).toBeNull();
    expect(workerTitle(h, "otra")).toBeNull();
  });

  it("el enjambre tiene workers vivos mientras quede alguno sin retirar", () => {
    expect(hasLiveWorkers(h)).toBe(true);
    expect(hasLiveWorkers(enjambre())).toBe(false);
    expect(hasLiveWorkers(enjambre(miembro("a", { eliminado: true })))).toBe(false);
  });
});

describe("anthillAnchor", () => {
  const tool: ToolPart = {
    tipo: "tool_call",
    id: "t1",
    herramienta: "anthill",
    titulo: "anthill",
    entrada: "{}",
    salida: null,
    aprobacion: "no_requerida",
    ok: null,
  };
  const anthill = (key: string, messageId: string): ShownRow => ({ kind: "anthill", key, messageId, tool });
  const text = (key: string, messageId: string): ShownRow => ({ kind: "text", key, text: "x", messageId });

  it("es la última fila que se ve del último mensaje con una llamada de Anthill", () => {
    const rows = [text("a:0", "m1"), anthill("m1:1", "m1"), text("m1:2", "m1"), text("m2:0", "m2")];
    expect(anthillAnchor(rows)).toBe("m1:2");
  });

  it("si hay dos mensajes con llamadas, el último", () => {
    const rows = [anthill("m1:0", "m1"), text("m1:1", "m1"), anthill("m2:0", "m2")];
    expect(anthillAnchor(rows)).toBe("m2:0");
  });

  it("es null si ningún mensaje llama a Anthill", () => {
    expect(anthillAnchor([text("a:0", "m1")])).toBeNull();
    expect(anthillAnchor([])).toBeNull();
  });

  it("salta la fila de «Trabajó…», que no es de ningún mensaje", () => {
    const rows: ShownRow[] = [
      anthill("m1:0", "m1"),
      { kind: "worked", key: "u:trabajo", turn: "u", label: "Trabajó", open: false },
    ];
    expect(anthillAnchor(rows)).toBe("m1:0");
  });
});
