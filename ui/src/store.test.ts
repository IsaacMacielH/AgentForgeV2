import { describe, expect, it } from "vitest";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { CoreEvent } from "./generated/CoreEvent";
import type { GrupoParalelo } from "./generated/GrupoParalelo";
import type { Hormiguero } from "./generated/Hormiguero";
import type { Mensaje } from "./generated/Mensaje";
import type { Snapshot } from "./generated/Snapshot";
import type { TurnState } from "./generated/TurnState";
import type { PendingApproval } from "./generated/PendingApproval";
import type { PostTablero } from "./generated/PostTablero";
import type { ServidorMcp } from "./generated/ServidorMcp";
import type { Tarea } from "./generated/Tarea";
import type { TareaProgramada } from "./generated/TareaProgramada";
import type { TextoGuardado } from "./generated/TextoGuardado";
import { approvalsOf, hasActiveWork, initialState, reducer, type State } from "./store";

const conversation = (id: string, turn: TurnState = { state: "idle" }): ConversationInfo => ({
  conversacion: {
    id,
    espacio: "e",
    titulo: id,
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
  turn,
  updated_at_ms: 1,
  en_cola: [],
  comandos_proyecto: [],
});
const snapshot = (seq: number, ...conversations: ConversationInfo[]): Snapshot => ({
  seq,
  sessions: [],
  espacios: [],
  conversations,
  grants: [],
  approvals: [],
  close_behavior: null,
  providers: [],
  presets: [],
  roles: [],
  instrucciones_orquestador: "",
  textos: [],
  favorites: [],
  terminals: [],
  avisos: {
    escritorio: true,
    sonido: false,
    al_terminar: true,
    al_fallar: true,
    al_pedir_permiso: true,
  },
  tareas: [],
  distros_wsl: [],
  auxiliar: null,
  grupos: [],
  herramienta_conocimiento: true,
  servidores_mcp: [],
  reserva: null,
  programadas: [],
  asistencia: false,
  hormigueros: [],
  argumentos_proveedor: [],
});
const task =(id: string, creada_ms: number, estado: Tarea["estado"] = "en_curso"): Tarea => ({
  id,
  conversacion: `w-${id}`,
  padre: null,
  profundidad: 1,
  agente: "codex",
  raices: [],
  estado,
  encargo: "x",
  resultado: null,
  orquestador: "o",
  depende_de: [],
  worktree: null,
  worktree_pendiente: null,
  entregado: null,
  notificada: false,
  nota: null,
  push_permitido: false,
  rol: null,
  instrucciones_rol: null,
  creada_ms,
});
const message = (id: string, texto = ""): Mensaje => ({
  id,
  parent_id: null,
  autor: { tipo: "agente", proveedor: "claude", modelo: "" },
  partes: [{ tipo: "text", texto }],
  creado_ms: 1,
  uso: null,
});
const events = (state: State, ...list: [number, CoreEvent][]) =>
  reducer(state, { type: "events", events: list.map(([seq, event]) => ({ seq, event })) });
const opened = (seq = 5): State =>
  reducer(reducer(initialState, { type: "snapshot", snapshot: snapshot(seq, conversation("c")) }), {
    type: "messages",
    conversation: "c",
    messages: [message("m", "Ho")],
    hasMore: false,
  });
const delta = (text: string, part = 0, id = "m"): CoreEvent => ({
  type: "part_delta",
  conversation: "c",
  message: id,
  part,
  text,
});
const texts = (state: State) =>
  state.threads.c.messages.map((m) => (m.partes[0].tipo === "text" ? m.partes[0].texto : ""));

describe("turnos en cola", () => {
  const queued: TurnState = { state: "queued", reason: "ocupada", can_use_worktree: false };

  it("cuenta como trabajo en curso", () => {
    const state = reducer(initialState, { type: "snapshot", snapshot: snapshot(1, conversation("c", queued)) });
    expect(hasActiveWork(state)).toBe(true);
  });

  it("se interrumpe si se pierde el núcleo", () => {
    const state = reducer(initialState, { type: "snapshot", snapshot: snapshot(1, conversation("c", queued)) });
    const lost = reducer(state, { type: "lost", reason: "x" });
    expect(lost.conversations[0].turn.state).toBe("interrupted");
    expect(hasActiveWork(lost)).toBe(false);
  });
});

describe("instantánea y eventos", () => {
  it("descarta lo que ya está en la instantánea", () => {
    expect(texts(events(opened(), [5, delta("X")]))).toEqual(["Ho"]);
    expect(texts(events(opened(), [4, delta("X")]))).toEqual(["Ho"]);
  });

  it("aplica un lote de deltas en orden", () => {
    const state = events(opened(), [6, delta("l")], [7, delta("a")]);
    expect(texts(state)).toEqual(["Hola"]);
    expect(state.seq).toBe(7);
  });

  it("un delta de un mensaje o parte desconocidos no rompe nada", () => {
    expect(texts(events(opened(), [6, delta("x", 0, "otro")]))).toEqual(["Ho"]);
    expect(texts(events(opened(), [6, delta("x", 9)]))).toEqual(["Ho"]);
  });

  it("de una conversación sin abrir no se guardan mensajes", () => {
    const state = events(opened(), [
      6,
      { type: "message_changed", conversation: "otra", message: message("x") },
    ]);
    expect(state.threads.otra).toBeUndefined();
    expect(state.seq).toBe(6);
  });

  it("un mensaje nuevo se añade y uno conocido se sustituye en su sitio", () => {
    let state = events(opened(), [
      6,
      { type: "message_changed", conversation: "c", message: message("n", "nuevo") },
    ]);
    expect(texts(state)).toEqual(["Ho", "nuevo"]);
    state = events(state, [
      7,
      { type: "message_changed", conversation: "c", message: message("m", "cambiado") },
    ]);
    expect(texts(state)).toEqual(["cambiado", "nuevo"]);
  });

  it("una conversación cambiada pasa la primera", () => {
    const state = reducer(initialState, {
      type: "snapshot",
      snapshot: snapshot(1, conversation("a"), conversation("b")),
    });
    const next = events(state, [
      2,
      { type: "conversation_changed", info: conversation("b", { state: "running" }) },
    ]);
    expect(next.conversations.map((c) => c.conversacion.id)).toEqual(["b", "a"]);
    expect(hasActiveWork(next)).toBe(true);
  });
});

describe("conversaciones eliminadas", () => {
  const base = () =>
    reducer(initialState, {
      type: "snapshot",
      snapshot: { ...snapshot(1, conversation("a"), conversation("b")), tareas: [task("t1", 1)] },
    });

  it("desaparece con su hilo, sus tareas y sus peticiones", () => {
    let state = reducer(base(), { type: "select", conversation: "b" });
    state = reducer(state, { type: "messages", conversation: "a", messages: [message("m")], hasMore: false });
    state = events(state, [2, { type: "approval_changed", approval: approval("p", "a") }]);
    const next = events(state, [3, { type: "conversation_removed", conversation: "a" }]);
    expect(next.conversations.map((c) => c.conversacion.id)).toEqual(["b"]);
    expect(next.threads.a).toBeUndefined();
    expect(next.approvals).toEqual([]);
    expect(next.selected).toBe("b");
  });

  it("quita las tareas que delegó, o que llevaba, y suelta la selección si era la suya", () => {
    const withTask = { ...base(), tareas: [{ ...task("t1", 1), orquestador: "a" }] };
    const selected = reducer(withTask, { type: "select", conversation: "a" });
    const next = events(selected, [2, { type: "conversation_removed", conversation: "a" }]);
    expect(next.tareas).toEqual([]);
    expect(next.selected).toBeNull();
  });
});

const approval = (id: string, conversation = "c"): PendingApproval => ({
  id,
  conversation,
  tool: "Write",
  summary: "Claude quiere escribir a.txt",
  reason: "Pregunta porque estás en modo Preguntar.",
  preview: { type: "file", path: "a.txt", content: "hola" },
  remember_subject: "escribir en D:\\Apps",
  remember_blocked: null,
  durable: false,
  created_at_ms: 1,
});

describe("peticiones de permiso", () => {
  it("llegan en orden, por conversación, y se resuelven", () => {
    let state = events(
      opened(),
      [6, { type: "approval_changed", approval: approval("a2") }],
      [7, { type: "approval_changed", approval: approval("a1") }],
      [8, { type: "approval_changed", approval: approval("a3", "otra") }],
    );
    expect(approvalsOf(state, "c").map((a) => a.id)).toEqual(["a1", "a2"]);
    state = events(state, [9, { type: "approval_resolved", id: "a1" }]);
    expect(approvalsOf(state, "c").map((a) => a.id)).toEqual(["a2"]);
  });

  it("pasar a duradera actualiza la misma petición", () => {
    const state = events(
      opened(),
      [6, { type: "approval_changed", approval: approval("a1") }],
      [7, { type: "approval_changed", approval: { ...approval("a1"), durable: true } }],
    );
    expect(state.approvals).toHaveLength(1);
    expect(state.approvals[0].durable).toBe(true);
  });

  it("la instantánea trae las concesiones y las peticiones", () => {
    const state = reducer(initialState, {
      type: "snapshot",
      snapshot: { ...snapshot(1), approvals: [approval("a1")] },
    });
    expect(state.approvals).toHaveLength(1);
  });

  it("las concesiones se sustituyen enteras", () => {
    const state = events(opened(), [
      6,
      {
        type: "grants_changed",
        grants: [
          {
            id: "g",
            efecto: "deny",
            sujeto: { tipo: "herramienta", patron: "Write" },
            alcance: "siempre",
            ambito: { tipo: "todas" },
            conversacion: null,
            huella_mcp: null,
          },
        ],
      },
    ]);
    expect(state.grants).toHaveLength(1);
  });
});

describe("páginas", () => {
  it("las anteriores van delante", () => {
    const state = reducer(opened(), {
      type: "older",
      conversation: "c",
      messages: [message("a", "antiguo")],
      hasMore: true,
    });
    expect(texts(state)).toEqual(["antiguo", "Ho"]);
    expect(state.threads.c.hasMore).toBe(true);
  });
});

describe("resync", () => {
  it("pide otra instantánea, aunque su seq sea 0, y esta lo resuelve", () => {
    const state = events(opened(), [0, { type: "resync" }]);
    expect(state.needsSnapshot).toBe(true);
    expect(state.seq).toBe(5);
    const fresh = reducer(state, { type: "snapshot", snapshot: snapshot(9, conversation("c")) });
    expect(fresh.needsSnapshot).toBe(false);
    expect(fresh.seq).toBe(9);
    expect(texts(fresh)).toEqual(["Ho"]);
  });
});

describe("núcleo perdido", () => {
  it("conserva lo que se veía, y un turno en curso deja de constar como tal", () => {
    const running = reducer(initialState, {
      type: "snapshot",
      snapshot: snapshot(1, conversation("c", { state: "running" })),
    });
    const state = reducer(running, { type: "lost", reason: "se cortó" });
    expect(state.connection).toEqual({ status: "lost", reason: "se cortó" });
    expect(state.conversations[0].turn).toEqual({ state: "interrupted" });
    expect(hasActiveWork(state)).toBe(false);
  });

  it("al reconectar se vuelve a conectado", () => {
    const lost = reducer(initialState, { type: "lost", reason: "x" });
    const state = reducer(reducer(lost, { type: "connecting" }), { type: "connected", corePid: 7 });
    expect(state.connection).toEqual({ status: "connected", corePid: 7 });
  });
});

describe("tareas", () => {
  it("llegan en la instantánea y cada cambio la sustituye en su sitio, de la más antigua a la más reciente", () => {
    let state = reducer(initialState, { type: "snapshot", snapshot: { ...snapshot(1), tareas: [task("b", 2)] } });
    state = reducer(state, {
      type: "events",
      events: [
        { seq: 2, event: { type: "task_changed", tarea: task("a", 1) } },
        { seq: 3, event: { type: "task_changed", tarea: task("b", 2, "terminada") } },
      ],
    });
    expect(state.tareas.map((t) => [t.id, t.estado])).toEqual([
      ["a", "en_curso"],
      ["b", "terminada"],
    ]);
  });
});

describe("textos guardados", () => {
  const texto = (id: string, nombre: string): TextoGuardado => ({
    id,
    tipo: "comando",
    nombre,
    descripcion: "",
    texto: "hola",
    espacio: null,
  });

  it("llegan en la instantánea y cada cambio los sustituye enteros", () => {
    expect(initialState.savedTexts).toEqual([]);
    let state = reducer(initialState, {
      type: "snapshot",
      snapshot: { ...snapshot(1), textos: [texto("a", "revisar")] },
    });
    expect(state.savedTexts.map((t) => t.nombre)).toEqual(["revisar"]);
    state = events(state, [2, { type: "saved_texts_changed", textos: [texto("b", "probar"), texto("c", "subir")] }]);
    expect(state.savedTexts.map((t) => t.nombre)).toEqual(["probar", "subir"]);
    expect(state.seq).toBe(2);
  });
});

describe("argumentos extra de proveedor", () => {
  it("llegan en la instantánea y cada cambio los sustituye enteros", () => {
    expect(initialState.providerArgs).toEqual([]);
    const global = { proveedor: "claude", espacio: null, argumentos: ["--fallback-model", "haiku"] };
    const deProyecto = { proveedor: "codex", espacio: "e-1", argumentos: ["-c", "personality=pragmatic"] };
    let state = reducer(initialState, {
      type: "snapshot",
      snapshot: { ...snapshot(1), argumentos_proveedor: [global] },
    });
    expect(state.providerArgs).toEqual([global]);
    state = events(state, [2, { type: "provider_args_changed", argumentos: [global, deProyecto] }]);
    expect(state.providerArgs).toEqual([global, deProyecto]);
    expect(state.providerArgs[1].espacio).toBe("e-1");
    expect(state.seq).toBe(2);
  });
});
describe("modelo auxiliar", () => {
  it("llega en la instantánea y cada cambio lo sustituye", () => {
    expect(initialState.auxiliar).toBeNull();
    const elegido = { agente: "claude", modelo: "haiku" };
    let state = reducer(initialState, { type: "snapshot", snapshot: { ...snapshot(1), auxiliar: elegido } });
    expect(state.auxiliar).toEqual(elegido);
    state = events(state, [2, { type: "auxiliary_changed", auxiliar: { agente: "codex", modelo: null } }]);
    expect(state.auxiliar).toEqual({ agente: "codex", modelo: null });
    state = events(state, [3, { type: "auxiliary_changed", auxiliar: null }]);
    expect(state.auxiliar).toBeNull();
    expect(state.seq).toBe(3);
  });
});

describe("modelo de reserva", () => {
  it("llega en la instantánea y cada cambio lo sustituye", () => {
    expect(initialState.fallback).toBeNull();
    const elegido = { agente: "claude", modelo: "haiku" };
    let state = reducer(initialState, { type: "snapshot", snapshot: { ...snapshot(1), reserva: elegido } });
    expect(state.fallback).toEqual(elegido);
    state = events(state, [2, { type: "fallback_changed", reserva: { agente: "codex", modelo: null } }]);
    expect(state.fallback).toEqual({ agente: "codex", modelo: null });
    state = events(state, [3, { type: "fallback_changed", reserva: null }]);
    expect(state.fallback).toBeNull();
    expect(state.seq).toBe(3);
  });
});
describe("multi-runs", () => {
  const grupo = (id: string, titulo: string): GrupoParalelo => ({
    id,
    espacio: "e",
    titulo,
    encargo: titulo,
    carriles: [
      { conversacion: `${id}-1`, agente: "claude", modelo: null, error: null },
      { conversacion: `${id}-2`, agente: "codex", modelo: "gpt-5", error: null },
    ],
    aislado: false,
    creado_ms: 1,
  });

  it("llegan en la instantánea y cada cambio los sustituye enteros", () => {
    expect(initialState.multiRuns).toEqual([]);
    let state = reducer(initialState, { type: "snapshot", snapshot: { ...snapshot(1), grupos: [grupo("g1", "uno")] } });
    expect(state.multiRuns.map((g) => g.titulo)).toEqual(["uno"]);
    state = events(state, [2, { type: "multi_runs_changed", grupos: [grupo("g2", "dos"), grupo("g3", "tres")] }]);
    expect(state.multiRuns.map((g) => g.id)).toEqual(["g2", "g3"]);
    state = events(state, [3, { type: "multi_runs_changed", grupos: [] }]);
    expect(state.multiRuns).toEqual([]);
    expect(state.seq).toBe(3);
  });
});
describe("notas, todos y planes", () => {
  it("el interruptor llega en la instantánea y cada cambio lo sustituye", () => {
    expect(initialState.knowledgeTool).toBe(true);
    let state = reducer(initialState, { type: "snapshot", snapshot: { ...snapshot(1), herramienta_conocimiento: false } });
    expect(state.knowledgeTool).toBe(false);
    state = events(state, [2, { type: "knowledge_tool_changed", activa: true }]);
    expect(state.knowledgeTool).toBe(true);
    state = events(state, [3, { type: "knowledge_tool_changed", activa: false }]);
    expect(state.knowledgeTool).toBe(false);
    expect(state.seq).toBe(3);
  });

  it("cada cambio sube el contador de su proyecto y no el de los demás", () => {
    expect(initialState.knowledgeRev).toEqual({});
    let state = reducer(initialState, { type: "snapshot", snapshot: snapshot(1) });
    state = events(
      state,
      [2, { type: "knowledge_changed", espacio: "e1" }],
      [3, { type: "knowledge_changed", espacio: "e1" }],
      [4, { type: "knowledge_changed", espacio: "e2" }],
    );
    expect(state.knowledgeRev).toEqual({ e1: 2, e2: 1 });
    // Uno que ya está en la instantánea no cuenta.
    state = events(state, [4, { type: "knowledge_changed", espacio: "e1" }]);
    expect(state.knowledgeRev.e1).toBe(2);
    expect(state.seq).toBe(4);
  });
});

describe("servidores mcp del usuario", () => {
  const servidor = (id: string, nombre: string): ServidorMcp => ({
    id,
    nombre,
    transporte: { tipo: "local", comando: "node", args: [], env: {} },
    activo: true,
    espacio: null,
  });

  it("llegan en la instantánea y cada cambio los sustituye enteros", () => {
    expect(initialState.mcpServers).toEqual([]);
    let state = reducer(initialState, {
      type: "snapshot",
      snapshot: { ...snapshot(1), servidores_mcp: [servidor("s1", "uno")] },
    });
    expect(state.mcpServers.map((s) => s.nombre)).toEqual(["uno"]);
    state = events(state, [
      2,
      {
        type: "mcp_servers_changed",
        servidores: [servidor("s2", "dos"), servidor("s3", "tres")],
      },
    ]);
    expect(state.mcpServers.map((s) => s.id)).toEqual(["s2", "s3"]);
    state = events(state, [3, { type: "mcp_servers_changed", servidores: [] }]);
    expect(state.mcpServers).toEqual([]);
    expect(state.seq).toBe(3);
  });
});

describe("tareas programadas", () => {
  const tarea = (id: string, nombre: string): TareaProgramada => ({
    id,
    nombre,
    espacio: "e1",
    texto: "prompt",
    agente: "claude",
    modelo: null,
    modo: "preguntar",
    horario: { tipo: "diario", horas: [{ hora: 9, minuto: 0 }] },
    activa: true,
    proxima_ms: 1000,
    ultima: null,
  });

  it("llegan en la instantánea y cada cambio las sustituye", () => {
    expect(initialState.scheduled).toEqual([]);
    let state = reducer(initialState, {
      type: "snapshot",
      snapshot: { ...snapshot(1), programadas: [tarea("t1", "primera")] },
    });
    expect(state.scheduled.map((t) => t.nombre)).toEqual(["primera"]);
    state = events(state, [
      2,
      {
        type: "scheduled_tasks_changed",
        tareas: [tarea("t2", "segunda"), tarea("t3", "tercera")],
      },
    ]);
    expect(state.scheduled.map((t) => t.id)).toEqual(["t2", "t3"]);
    state = events(state, [3, { type: "scheduled_tasks_changed", tareas: [] }]);
    expect(state.scheduled).toEqual([]);
    expect(state.seq).toBe(3);
  });

  it("session_assist_changed actualiza el ajuste de asistencia", () => {
    let state = reducer(initialState, { type: "snapshot", snapshot: { ...snapshot(1), asistencia: false } });
    expect(state.assist).toBe(false);
    state = events(state, [2, { type: "session_assist_changed", activa: true }]);
    expect(state.assist).toBe(true);
    state = events(state, [3, { type: "session_assist_changed", activa: false }]);
    expect(state.assist).toBe(false);
  });

  it("anthill_changed añade al final y, repetido con el mismo id, sustituye sin moverlo", () => {
    const hormiguero = (id: string, titulo: string): Hormiguero => ({
      id,
      coordinador: id,
      titulo,
      miembros: [],
      canales: [],
      cabeza: 0,
      terminado: false,
      vista: null,
      creado_ms: 1,
    });
    let state = events(initialState, [1, { type: "anthill_changed", hormiguero: hormiguero("h1", "Uno") }]);
    expect(state.hormigueros.map((h) => h.titulo)).toEqual(["Uno"]);
    state = events(state, [2, { type: "anthill_changed", hormiguero: hormiguero("h2", "Dos") }]);
    expect(state.hormigueros.map((h) => h.titulo)).toEqual(["Uno", "Dos"]);
    state = events(state, [3, { type: "anthill_changed", hormiguero: hormiguero("h1", "Uno bis") }]);
    expect(state.hormigueros.map((h) => h.titulo)).toEqual(["Uno bis", "Dos"]);
    expect(state.seq).toBe(3);
  });

  it("board_posted avanza seq y no cambia los hormigueros", () => {
    const hormiguero: Hormiguero = {
      id: "h1",
      coordinador: "c1",
      titulo: "Uno",
      miembros: [],
      canales: [],
      cabeza: 1,
      terminado: false,
      vista: null,
      creado_ms: 1,
    };
    let state = events(initialState, [1, { type: "anthill_changed", hormiguero }]);
    state = events(state, [
      2,
      {
        type: "board_posted",
        hormiguero: "h1",
        post: { seq: 1, autor: "coordinator", texto: "hola", ms: 2, tipo: "normal", menciones: [], todos: false, canal: null },
      },
    ]);
    expect(state.seq).toBe(2);
    expect(state.hormigueros).toEqual([hormiguero]);
  });

  it("un tablero se carga mezclando, y los avisos lo mantienen sin duplicar", () => {
    const post = (seq: number): PostTablero => ({
      seq,
      autor: "coordinator",
      texto: `m${seq}`,
      ms: seq,
      tipo: "normal",
      menciones: [],
      todos: false,
      canal: null,
    });
    // Un aviso de un tablero sin cargar no crea la clave.
    let state = events(initialState, [1, { type: "board_posted", hormiguero: "h1", post: post(1) }]);
    expect(state.tableros.h1).toBeUndefined();
    // La carga llega desordenada y se mezcla.
    state = reducer(state, { type: "board_loaded", hormiguero: "h1", posts: [post(2), post(1)] });
    expect(state.tableros.h1.map((p) => p.seq)).toEqual([1, 2]);
    // Los avisos añaden al tablero cargado, y uno repetido no duplica.
    state = events(state, [2, { type: "board_posted", hormiguero: "h1", post: post(3) }]);
    expect(state.tableros.h1.map((p) => p.seq)).toEqual([1, 2, 3]);
    state = events(state, [3, { type: "board_posted", hormiguero: "h1", post: post(3) }]);
    expect(state.tableros.h1.map((p) => p.seq)).toEqual([1, 2, 3]);
  });
});

