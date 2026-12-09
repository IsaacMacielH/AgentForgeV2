import { describe, expect, it } from "vitest";
import type { Carril } from "./generated/Carril";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { Mensaje } from "./generated/Mensaje";
import type { Parte } from "./generated/Parte";
import type { PendingApproval } from "./generated/PendingApproval";
import type { ProviderInfo } from "./generated/ProviderInfo";
import {
  groupOf,
  groupSettled,
  initialLanes,
  laneIds,
  laneSummary,
  launchProblem,
  MAX_LANES,
  toRequest,
  type LaneDraft,
} from "./multirun";

const provider = (id: string, over: Partial<ProviderInfo> = {}): ProviderInfo => ({
  id,
  nombre: id.toUpperCase(),
  letra: id[0],
  color: "#000",
  estado: "disponible",
  detalle: null,
  login: null,
  aviso: null,
  tarjetas: true,
  informa_limites: false,
  modelos: [{ id: "a", nombre: "Modelo A", esfuerzos: [], esfuerzo_predeterminado: null }],
  esfuerzos_predeterminado: [],
  origen_modelos: "manifiesto",
  modos: [],
  agentes_sesion: [],
  limites: [],
  limites_ms: null,
  donde: { tipo: "automatico" },
  ejecuta_en: null,
  admite_wsl: false,
  clave: null,
  version_cli: null,
  comandos: [],
  novedad: null,
  admite_steer: false,
  ...over,
});

const four = [provider("claude"), provider("codex"), provider("opencode"), provider("agy")];
const lane = (key: string, agente: string, modelo: string | null = null): LaneDraft => ({ key, agente, modelo });
const agents = (lanes: LaneDraft[]) => lanes.map((l) => l.agente);

describe("initialLanes", () => {
  it("con cuatro CLIs, la actual y la siguiente", () => {
    expect(agents(initialLanes(four, "claude"))).toEqual(["claude", "codex"]);
    expect(agents(initialLanes(four, "opencode"))).toEqual(["opencode", "agy"]);
    // La siguiente de la última es la primera.
    expect(agents(initialLanes(four, "agy"))).toEqual(["agy", "claude"]);
    const lanes = initialLanes(four, "codex");
    expect(lanes.every((l) => l.modelo === null)).toBe(true);
    expect(new Set(lanes.map((l) => l.key)).size).toBe(2);
  });

  it("la siguiente se salta las que no se pueden usar", () => {
    const providers = [
      provider("claude"),
      provider("codex", { estado: "sin_instalar" }),
      provider("opencode", { estado: "sin_sesion" }),
      provider("agy", { estado: "sin_comprobar" }),
    ];
    expect(agents(initialLanes(providers, "claude"))).toEqual(["claude", "agy"]);
  });

  it("con una sola, dos veces esa", () => {
    expect(agents(initialLanes([provider("codex")], "codex"))).toEqual(["codex", "codex"]);
    const providers = [provider("claude"), provider("codex", { estado: "sin_instalar" })];
    expect(agents(initialLanes(providers, "claude"))).toEqual(["claude", "claude"]);
  });

  it("con la actual sin instalar, empieza por la primera disponible", () => {
    const providers = [
      provider("claude", { estado: "sin_instalar" }),
      provider("codex"),
      provider("opencode"),
    ];
    expect(agents(initialLanes(providers, "claude"))).toEqual(["codex", "opencode"]);
  });
});

describe("launchProblem", () => {
  const ok = [lane("0", "claude"), lane("1", "codex")];

  it("un caso válido no tiene problema", () => {
    expect(launchProblem("compara esto", ok, four)).toBeNull();
    // La misma CLI con otro modelo es otra fila.
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "claude", "a")], four)).toBeNull();
  });

  it("sin encargo", () => {
    expect(launchProblem("  \n ", ok, four)).toBe("Escribe el encargo.");
  });

  it("menos de dos filas o más de cinco", () => {
    expect(launchProblem("x", [lane("0", "claude")], four)).toBe("Elige al menos 2 agentes.");
    const six = Array.from({ length: MAX_LANES + 1 }, (_, i) => lane(String(i), "claude", `m${i}`));
    expect(launchProblem("x", six, four)).toBe("Como mucho, 5 agentes.");
  });

  it("una CLI sin instalar o sin sesión", () => {
    const providers = [provider("claude"), provider("codex", { estado: "sin_instalar" }), provider("opencode", { estado: "sin_sesion" })];
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "codex")], providers)).toBe("CODEX no está instalado.");
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "opencode")], providers)).toBe("OPENCODE no tiene sesión.");
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "otra")], providers)).toBe("otra no está instalado.");
  });

  it("dos filas idénticas", () => {
    expect(launchProblem("x", [lane("0", "claude"), lane("1", "claude")], four)).toBe(
      "Dos filas tienen el mismo agente y el mismo modelo.",
    );
    expect(launchProblem("x", [lane("0", "codex", "a"), lane("1", "claude"), lane("2", "codex", "a")], four)).toBe(
      "Dos filas tienen el mismo agente y el mismo modelo.",
    );
  });
});

describe("toRequest", () => {
  it("cada fila con su CLI y su modelo, y sin esfuerzo", () => {
    expect(toRequest([lane("0", "claude"), lane("1", "codex", "a")])).toEqual([
      { agente: "claude", modelo: null, esfuerzo: null },
      { agente: "codex", modelo: "a", esfuerzo: null },
    ]);
  });
});

const carril = (conversacion: string, over: Partial<Carril> = {}): Carril => ({
  conversacion,
  agente: "claude",
  modelo: null,
  error: null,
  ...over,
});

const grupo = (id: string, carriles: Carril[]): GrupoParalelo => ({
  id,
  espacio: "e1",
  titulo: "Arregla el test",
  encargo: "Arregla el test",
  carriles,
  aislado: false,
  creado_ms: 0,
});

const info = (id: string, turn: ConversationInfo["turn"] = { state: "idle" }, sinVer = false): ConversationInfo => ({
  conversacion: {
    id,
    espacio: "e1",
    titulo: "Arregla el test",
    titulo_manual: false,
    raices: [],
    forma_trabajo: "directo",
    modo_permisos: "preguntar",
    preajuste_permisos: null,
    agente_sesion: null,
    agente: "claude",
    modelo: null,
    esfuerzo: null,
    sin_ver: sinVer,
    fijada: false,
    archivada: false,
    tarea: null,
    equipo: { apagados: [], modelos: [] },
    uso: { tokens_entrada: 0, tokens_salida: 0, coste_micro_usd: 0, turnos: 0, contexto_tokens: null, contexto_ventana: null },
    objetivo: null,
    grupo: "g1",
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
  turn,
  updated_at_ms: 0,
  en_cola: [],
  comandos_proyecto: [],
});

const mensaje = (id: string, partes: Parte[], agente = true): Mensaje => ({
  id,
  parent_id: null,
  autor: agente ? { tipo: "agente", proveedor: "claude", modelo: "m" } : { tipo: "usuario" },
  partes,
  creado_ms: 0,
  uso: null,
});

const resultado = (archivos: number): Parte => ({
  tipo: "turn_result",
  raices: [
    {
      raiz: "r1",
      ruta: "C:\proyecto",
      verificado: true,
      archivos: Array.from({ length: archivos }, (_, i) => ({ ruta: `a${i}.txt`, cambio: "modificado" as const })),
      nota: null,
    },
  ],
  fuera: [],
});

const approval = (conversation: string): PendingApproval => ({
  id: "a1",
  conversation,
  created_at_ms: 0,
  tool: "write_file",
  summary: "quiere escribir",
  reason: "prueba",
  preview: { type: "file", path: "a.txt", content: null },
  remember_subject: null,
  remember_blocked: null,
  durable: false,
});

describe("groupOf y laneIds", () => {
  const groups = [grupo("g1", [carril("c1"), carril("c2")]), grupo("g2", [carril("c3"), carril("c4")])];

  it("el grupo de un carril, y ninguno para lo demás", () => {
    expect(groupOf(groups, "c3")?.id).toBe("g2");
    expect(groupOf(groups, "c9")).toBeUndefined();
  });

  it("los carriles de todos los grupos, y ninguno sin grupos", () => {
    expect([...laneIds(groups)].sort()).toEqual(["c1", "c2", "c3", "c4"]);
    expect(laneIds([]).size).toBe(0);
  });
});

describe("laneSummary", () => {
  it("sin mensajes: sin texto ni archivos", () => {
    const summary = laneSummary(carril("c1", { agente: "codex", modelo: "o3" }), info("c1", { state: "running" }), undefined, []);
    expect(summary).toEqual({
      conversation: "c1",
      agent: "codex",
      model: "o3",
      attention: "working",
      lastText: "",
      filesChanged: null,
      error: null,
    });
  });

  it("una respuesta larga sale en una línea y cortada a 280", () => {
    const long = `Primera línea\n\n${"palabra ".repeat(80)}`;
    const messages = [
      mensaje("m1", [{ tipo: "text", texto: "Arregla el test" }], false),
      mensaje("m2", [{ tipo: "text", texto: long }]),
    ];
    const { lastText } = laneSummary(carril("c1"), info("c1", { state: "idle" }, true), messages, []);
    expect(lastText.length).toBeLessThanOrEqual(280);
    expect(lastText).not.toContain("\n");
    expect(lastText.startsWith("Primera línea palabra")).toBe(true);
    expect(lastText.endsWith("…")).toBe(true);
  });

  it("lo último que dijo el agente, aunque luego haya una respuesta sin texto", () => {
    const messages = [mensaje("m1", [{ tipo: "text", texto: "Hecho." }]), mensaje("m2", [{ tipo: "notice", texto: "aviso" }])];
    expect(laneSummary(carril("c1"), info("c1"), messages, []).lastText).toBe("Hecho.");
  });

  it("un resultado de turno de 3 archivos", () => {
    const messages = [mensaje("m1", [{ tipo: "text", texto: "Cambié tres." }, resultado(3)])];
    const summary = laneSummary(carril("c1"), info("c1", { state: "idle" }, true), messages, []);
    expect(summary.filesChanged).toBe(3);
    expect(summary.attention).toBe("done");
    // Sin resultado de turno no hay dato.
    expect(laneSummary(carril("c1"), info("c1"), [mensaje("m1", [{ tipo: "text", texto: "x" }])], []).filesChanged).toBeNull();
  });

  it("un carril con error falló", () => {
    const summary = laneSummary(carril("c1", { error: "No se pudo crear su worktree" }), info("c1"), [], []);
    expect(summary.attention).toBe("failed");
    expect(summary.error).toBe("No se pudo crear su worktree");
  });

  it("con una petición de permiso, te necesita", () => {
    expect(laneSummary(carril("c1"), info("c1", { state: "running" }), [], [approval("c1")]).attention).toBe("blocked");
    expect(laneSummary(carril("c1"), info("c1", { state: "running" }), [], [approval("c2")]).attention).toBe("working");
  });
});

describe("groupSettled", () => {
  const summary = (conversation: string, turn: ConversationInfo["turn"]) =>
    laneSummary(carril(conversation), info(conversation, turn, true), [], []);

  it("con uno trabajando, no", () => {
    expect(groupSettled([summary("c1", { state: "idle" }), summary("c2", { state: "running" })])).toBe(false);
  });

  it("con todos parados, sí", () => {
    expect(
      groupSettled([summary("c1", { state: "idle" }), summary("c2", { state: "failed", kind: "other", message: "x" })]),
    ).toBe(true);
  });
});
