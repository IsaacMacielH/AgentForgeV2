import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationToMarkdown, exportFileName } from "./exportMarkdown";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";

const info: ConversationInfo = {
  conversacion: {
    id: "c1",
    espacio: "e1",
    titulo: "Arreglar el login",
    titulo_manual: false,
    raices: [
      {
        id: "r1",
        ruta: "D:\\proyectos\\web",
        es_git: true,
        acceso: "lectura_escritura",
        origen: "dialogo",
        estado_config: "sin_configuracion",
        elementos_config: [],
      },
    ],
    forma_trabajo: "directo",
    modo_permisos: "preguntar",
    preajuste_permisos: null,
    agente_sesion: null,
    agente: "claude",
    modelo: "opus",
    esfuerzo: null,
    sin_ver: false,
    fijada: false,
    archivada: false,
    tarea: null,
    equipo: { apagados: [], modelos: [] },
    uso: { tokens_entrada: 0, tokens_salida: 0, coste_micro_usd: 0, turnos: 0, contexto_tokens: null, contexto_ventana: null },
    objetivo: null,
    grupo: null,
    resumen: null,
    sugerencia: null,
    en_curso: false,
    carpeta: null,
    revision: null,
    revisa_a: null,
    bifurcada_de: null,
    anthill: { modelos: [], narrador: null },
    hormiga: null,
  },
  turn: { state: "idle" },
  updated_at_ms: 1000,
  en_cola: [],
  comandos_proyecto: [],
} as ConversationInfo;

const usuario = (id: string, partes: Parte[]): Mensaje => ({
  id,
  parent_id: null,
  autor: { tipo: "usuario" },
  partes,
  creado_ms: 1000,
  uso: null,
});

const agente = (id: string, partes: Parte[]): Mensaje => ({
  id,
  parent_id: null,
  autor: { tipo: "agente", proveedor: "claude", modelo: "opus" },
  partes,
  creado_ms: 2000,
  uso: null,
});

const agentName = (id: string) => (id === "claude" ? "Claude Code" : id);

describe("conversationToMarkdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 12, 9, 5));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const messages: Mensaje[] = [
    usuario("m1", [
      { tipo: "text", texto: "Revisa el login" },
      { tipo: "adjunto", nombre: "captura.png", tipo_adjunto: "imagen" },
      { tipo: "adjunto", nombre: "notas.txt", tipo_adjunto: "texto" },
    ]),
    agente("m2", [
      { tipo: "thinking", texto: "PENSAMIENTO SECRETO" },
      { tipo: "text", texto: "Miro el archivo." },
      {
        tipo: "tool_call",
        id: "t1",
        herramienta: "Read",
        titulo: "Leer login.ts",
        entrada: '{"file_path":"ENTRADA_SECRETA"}',
        salida: "SALIDA_SECRETA",
        aprobacion: "no_requerida",
        ok: true,
      },
      { tipo: "file_change", raiz: "r1", ruta: "src/login.ts" },
      { tipo: "text", texto: "Listo.\n" },
    ]),
  ];

  it("produce el formato exacto", () => {
    expect(conversationToMarkdown(info, messages, agentName)).toBe(
      [
        "# Arreglar el login",
        "",
        "- Carpeta: `D:\\proyectos\\web`",
        "- Agente: Claude Code · opus",
        "- Exportada: 2026-11-12 09:05",
        "",
        "## Tú",
        "",
        "Revisa el login",
        "",
        "Adjuntos: captura.png, notas.txt",
        "",
        "## Claude Code",
        "",
        "Miro el archivo.",
        "",
        "> Herramienta: Leer login.ts",
        "",
        "> Cambió: `src/login.ts`",
        "",
        "Listo.",
        "",
      ].join("\n"),
    );
  });

  it("no saca el razonamiento ni la entrada ni la salida de las herramientas", () => {
    const text = conversationToMarkdown(info, messages, agentName);
    expect(text).not.toContain("PENSAMIENTO SECRETO");
    expect(text).not.toContain("ENTRADA_SECRETA");
    expect(text).not.toContain("SALIDA_SECRETA");
  });

  it("omite un mensaje del agente que solo razona", () => {
    const text = conversationToMarkdown(
      info,
      [usuario("m1", [{ tipo: "text", texto: "hola" }]), agente("m2", [{ tipo: "thinking", texto: "pienso" }])],
      agentName,
    );
    expect(text).not.toContain("## Claude Code");
    expect(text.endsWith("## Tú\n\nhola\n")).toBe(true);
  });

  it("resume avisos, errores, resultados y delegaciones", () => {
    const text = conversationToMarkdown(
      info,
      [
        agente("m1", [
          { tipo: "notice", texto: "Se reanudó" },
          { tipo: "error", texto: "Falló" },
          {
            tipo: "turn_result",
            raices: [
              {
                raiz: "r1",
                ruta: "D:\\proyectos\\web",
                verificado: true,
                archivos: [
                  { ruta: "a.ts", cambio: "modificado" },
                  { ruta: "b.ts", cambio: "anadido" },
                ],
                nota: null,
              },
            ],
            fuera: [],
          },
          { tipo: "delegation", tarea: "t9" },
          { tipo: "question", texto: "¿Sigo?" },
          { tipo: "root_added", raiz: "r2", ruta: "D:\\otra" },
        ]),
      ],
      agentName,
    );
    expect(text).toContain(
      "## Claude Code\n\n> Aviso: Se reanudó\n\n> Error: Falló\n\n> Archivos cambiados: 2\n\n> Delegó la tarea t9\n",
    );
    expect(text).not.toContain("¿Sigo?");
    expect(text).not.toContain("D:\\otra");
  });
});

describe("exportFileName", () => {
  const now = new Date(2026, 10, 12, 23, 59);

  it("quita acentos y símbolos", () => {
    expect(exportFileName("¡Canción Ñandú: versión 2.0!", now)).toBe("cancion-nandu-version-2-0-2026-11-12.md");
  });

  it("usa «conversacion» si el título queda vacío", () => {
    expect(exportFileName("", now)).toBe("conversacion-2026-11-12.md");
    expect(exportFileName("¿¡!?", now)).toBe("conversacion-2026-11-12.md");
  });

  it("corta el título a 60 caracteres", () => {
    const name = exportFileName("a".repeat(100), now);
    expect(name).toBe(`${"a".repeat(60)}-2026-11-12.md`);
    const words = exportFileName("palabra ".repeat(20), now).replace(/-2026-11-12\.md$/, "");
    expect(words.length).toBeLessThanOrEqual(60);
    expect(words.endsWith("-")).toBe(false);
  });
});
