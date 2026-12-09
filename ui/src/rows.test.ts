import { describe, expect, it } from "vitest";
import type { Aprobacion } from "./generated/Aprobacion";
import type { Bifurcacion } from "./generated/Bifurcacion";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";
import { buildRows, forkOrigin, summarize, type ToolPart, toolInput } from "./rows";

const tool = (herramienta: string, aprobacion: Aprobacion = "no_requerida"): Parte => ({
  tipo: "tool_call",
  id: herramienta,
  herramienta,
  titulo: `${herramienta}: a`,
  entrada: "{}",
  salida: null,
  aprobacion,
  ok: true,
});
const agent = (...partes: Parte[]): Mensaje => ({
  id: "m",
  parent_id: null,
  autor: { tipo: "agente", proveedor: "claude", modelo: "" },
  partes,
  creado_ms: 1,
  uso: null,
});
const text = (texto: string): Parte => ({ tipo: "text", texto });

describe("raíces y resultados", () => {
  it("una carpeta añadida y el resultado son filas propias, fuera de la actividad", () => {
    const rows = buildRows([
      agent(
        { tipo: "root_added", raiz: "r", ruta: "D:\\Apps" },
        tool("Write"),
        {
          tipo: "turn_result",
          raices: [
            {
              raiz: "r",
              ruta: "D:\\Apps",
              verificado: true,
              archivos: [{ ruta: "a.txt", cambio: "anadido" }],
              nota: null,
            },
          ],
          fuera: ["E:\\x.txt"],
        },
      ),
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["root_added", "activity", "result"]);
    expect(rows[0]).toMatchObject({ root: "r", path: "D:\\Apps" });
    expect(rows[2]).toMatchObject({ outside: ["E:\\x.txt"] });
  });
});

describe("llamadas de Anthill", () => {
  it("cada llamada permitida es su propia fila, fuera de la actividad que la rodea", () => {
    const rows = buildRows([
      agent(tool("Read"), tool("mcp__agentforge__anthill"), tool("mcp__agentforge__post_message"), tool("Bash"), text("listo")),
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["activity", "anthill", "anthill", "activity", "text"]);
    expect(rows[1]).toMatchObject({ tool: { herramienta: "mcp__agentforge__anthill" } });
  });

  it("una llamada de Anthill rechazada sigue siendo una denegación", () => {
    const rows = buildRows([agent(tool("anthill", "rechazada"))]);
    expect(rows.map((row) => row.kind)).toEqual(["denied"]);
  });

  it("otras herramientas del mismo servidor siguen en la actividad", () => {
    const rows = buildRows([agent(tool("mcp__agentforge__delegate_task"))]);
    expect(rows.map((row) => row.kind)).toEqual(["activity"]);
  });
});

describe("filas", () => {
  it("un mensaje del usuario es una fila", () => {
    const rows = buildRows([
      {
        id: "u",
        parent_id: null,
        autor: { tipo: "usuario" },
        partes: [text("hola")],
        creado_ms: 1,
        uso: null,
      },
    ]);
    expect(rows).toEqual([{ kind: "user", key: "u", text: "hola", files: [], at: 1, messageId: "u" }]);
  });

  it("los adjuntos del usuario van en su fila, por su nombre", () => {
    const rows = buildRows([
      {
        id: "u",
        parent_id: null,
        autor: { tipo: "usuario" },
        partes: [
          text("mira"),
          { tipo: "adjunto", nombre: "captura.png", tipo_adjunto: "imagen" },
          { tipo: "adjunto", nombre: "notas.txt", tipo_adjunto: "texto" },
        ],
        creado_ms: 1,
        uso: null,
      },
    ]);
    expect(rows).toEqual([
      {
        kind: "user",
        key: "u",
        text: "mira",
        files: [
          { name: "captura.png", kind: "imagen" },
          { name: "notas.txt", kind: "texto" },
        ],
        at: 1,
        messageId: "u",
      },
    ]);
  });

  it("cada texto es su fila y la actividad seguida se agrupa", () => {
    const rows = buildRows([agent(text("a"), tool("Read"), tool("Edit"), text("b"))]);
    expect(rows.map((row) => row.kind)).toEqual(["text", "activity", "text"]);
    expect(rows[1].kind === "activity" && rows[1].parts).toHaveLength(2);
  });

  it("una denegación se ve siempre y corta el grupo", () => {
    const rows = buildRows([agent(tool("Read"), tool("Write", "rechazada"), tool("Read"))]);
    expect(rows.map((row) => row.kind)).toEqual(["activity", "denied", "activity"]);
  });

  it("los avisos y errores quedan a la vista", () => {
    const rows = buildRows([
      agent({ tipo: "notice", texto: "Cancelado" }, { tipo: "error", texto: "falló" }),
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["notice", "error"]);
  });

  it("la decisión queda escrita, y lo pendiente no ocupa fila", () => {
    const approval = (estado: Aprobacion): Parte => ({
      tipo: "approval",
      peticion: "a",
      texto: "Claude quiere escribir a.txt",
      estado,
    });
    expect(buildRows([agent(approval("pendiente"))])).toEqual([]);
    const rows = buildRows([agent(approval("permitida"), approval("rechazada"))]);
    expect(rows.map((row) => (row.kind === "notice" ? row.text : ""))).toEqual([
      "Permitido: Claude quiere escribir a.txt",
      "Rechazado: Claude quiere escribir a.txt",
    ]);
  });

  it("las claves son estables al crecer el mensaje", () => {
    const first = buildRows([agent(text("a"))]);
    const second = buildRows([agent(text("ab"), tool("Read"))]);
    expect(second[0].key).toBe(first[0].key);
  });

  it("un mensaje vacío no da filas", () => {
    expect(buildRows([agent()])).toEqual([]);
  });
});

describe("resumen", () => {
  it("cuenta por tipo de acción", () => {
    expect(summarize([tool("Read"), tool("Read"), tool("Edit"), tool("Otra")])).toBe(
      "leyó 2, editó 1, usó 1",
    );
  });

  it("solo razonamiento", () => {
    expect(summarize([{ tipo: "thinking", texto: "x" }])).toBe("razonó");
  });
});

it("una delegación es una fila propia, fuera de la actividad", () => {
  const rows = buildRows([agent(tool("Read"), { tipo: "delegation", tarea: "t1" }, text("Delegado."))]);
  expect(rows.map((row) => row.kind)).toEqual(["activity", "delegation", "text"]);
  expect(rows[1]).toMatchObject({ kind: "delegation", task: "t1" });
});

describe("errores", () => {
  it("el error que la CLI también escribió como texto se ve una vez", () => {
    const error: Parte = { tipo: "error", texto: "Not logged in · Please run /login" };
    const rows = buildRows([agent(text("Not logged in · Please run /login"), error)]);
    expect(rows.map((row) => row.kind)).toEqual(["error"]);
  });

  it("un texto distinto antes del error se queda", () => {
    const rows = buildRows([agent(text("Voy a mirarlo."), { tipo: "error", texto: "falló" })]);
    expect(rows.map((row) => row.kind)).toEqual(["text", "error"]);
  });
});

describe("pie de la respuesta", () => {
  it("va en la última fila de cada respuesta, con su hora y todo su texto", () => {
    const rows = buildRows([agent(text("uno"), tool("Read"), text("dos"))]);
    expect(rows.map((row) => row.end)).toEqual([undefined, undefined, { at: 1, text: "uno\n\ndos" }]);
  });

  it("una respuesta sin filas no deja pie en la anterior", () => {
    const rows = buildRows([agent(text("a")), { ...agent(), id: "n" }]);
    expect(rows).toHaveLength(1);
    expect(rows[0].end).toEqual({ at: 1, text: "a" });
  });
});

describe("entrada de una herramienta", () => {
  const call = (herramienta: string, entrada: string): ToolPart => ({ ...(tool(herramienta) as ToolPart), entrada });

  it("un comando lleva `$` y una ruta va tal cual", () => {
    expect(toolInput(call("Bash", '{"command":"ls -la"}'))).toBe("$ ls -la");
    expect(toolInput(call("Read", '{"file_path":"src/a.txt"}'))).toBe("src/a.txt");
    expect(toolInput(call("exec_command", '{"cmd":["git","status"]}'))).toBe("$ git status");
  });

  it("sin un campo conocido, o con JSON roto, no dice nada", () => {
    expect(toolInput(call("Otra", '{"x":1}'))).toBe("");
    expect(toolInput(call("Read", "{roto"))).toBe("");
  });
});

function mkConv(id: string, titulo: string, bifurcada_de: Bifurcacion | null = null): ConversationInfo {
  return {
    conversacion: {
      id,
      espacio: "e1",
      titulo,
      titulo_manual: false,
      raices: [],
      forma_trabajo: "directo",
      modo_permisos: "preguntar",
      preajuste_permisos: null,
      agente_sesion: null,
      agente: "claude",
      modelo: null,
      esfuerzo: null,
      sin_ver: false,
      fijada: false,
      archivada: false,
      tarea: null,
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
      grupo: null,
      resumen: null,
      sugerencia: null,
      en_curso: false,
      carpeta: null,
      revision: null,
      revisa_a: null,
      bifurcada_de,
      anthill: { modelos: [], narrador: null },
      hormiga: null,
    },
    turn: { state: "idle" },
    updated_at_ms: 1000,
    en_cola: [],
    comandos_proyecto: [],
  };
}

describe("forkOrigin", () => {
  it("sin bifurcación devuelve null", () => {
    const c1 = mkConv("c1", "Principal");
    expect(forkOrigin(c1, [c1])).toBeNull();
  });

  it("con la original presente devuelve su id y título", () => {
    const orig = mkConv("c1", "Original");
    const forked = mkConv("c2", "Bifurcada", { conversacion: "c1", mensaje: "m1" });
    expect(forkOrigin(forked, [orig, forked])).toEqual({ id: "c1", title: "Original" });
  });

  it("con la original borrada devuelve missing: true", () => {
    const forked = mkConv("c2", "Bifurcada", { conversacion: "c1", mensaje: "m1" });
    expect(forkOrigin(forked, [forked])).toEqual({ missing: true });
  });
});

describe("messageId", () => {
  it("cada fila lleva el id de su mensaje", () => {
    const rows = buildRows([
      {
        id: "u1",
        parent_id: null,
        autor: { tipo: "usuario" },
        partes: [text("hola")],
        creado_ms: 1,
        uso: null,
      },
      agent(text("respuesta")),
    ]);
    expect(rows[0].messageId).toBe("u1");
    expect(rows[1].messageId).toBe("m");
  });
});
