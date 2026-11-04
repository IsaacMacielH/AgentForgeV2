import { describe, expect, it } from "vitest";
import type { Aprobacion } from "./generated/Aprobacion";
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";
import { buildRows, summarize } from "./rows";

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

describe("filas", () => {
  it("un mensaje del usuario es una fila", () => {
    const rows = buildRows([
      {
        id: "u",
        parent_id: null,
        autor: { tipo: "usuario" },
        partes: [text("hola")],
        creado_ms: 1,
      },
    ]);
    expect(rows).toEqual([{ kind: "user", key: "u", text: "hola", files: [] }]);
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
