import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { DirEntry } from "./generated/DirEntry";
import type { Espacio } from "./generated/Espacio";
import type { MessageHit } from "./generated/MessageHit";
import type { PendingApproval } from "./generated/PendingApproval";
import type { Tarea } from "./generated/Tarea";
import {
  ageLabel,
  canSearchMessages,
  DEFAULT_SEARCH_VIEW,
  detectPrefix,
  type FileEntry,
  fileScore,
  hasFilters,
  highlight,
  indexFiles,
  type ListFolder,
  loadSearchView,
  messageRows,
  normalize,
  rank,
  saveSearchView,
  searchCommands,
  searchConversations,
  searchFiles,
  searchProjects,
  skipFolder,
} from "./search";

const espacio = (id: string, nombre: string, carpeta: string | null = null): Espacio => ({
  id,
  nombre,
  carpeta_identidad: carpeta,
  diseno_paneles: null,
  equipo: null,
  acciones: [],
  chats: false,
  worktree_de: null,
  rama: null,
  retirado: false,
  preparacion: [],
  carpetas: [],
  anthill: { modelos: [], narrador: null },
});

function info(
  id: string,
  titulo: string,
  espacioId: string,
  opts: { ms?: number; sinVer?: boolean; waiting?: boolean; tarea?: string | null } = {},
): ConversationInfo {
  return {
    conversacion: {
      id,
      espacio: espacioId,
      titulo,
      titulo_manual: false,
      raices: [],
      forma_trabajo: "directo",
      modo_permisos: "preguntar",
      preajuste_permisos: null,
      agente_sesion: null,
      agente: "fake",
      modelo: null,
      esfuerzo: null,
      sin_ver: opts.sinVer ?? false,
      fijada: false,
      archivada: false,
      tarea: opts.tarea ?? null,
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
    turn: opts.waiting ? { state: "waiting_decision" } : { state: "idle" },
    updated_at_ms: opts.ms ?? 1000,
    en_cola: [],
    comandos_proyecto: [],
  } as ConversationInfo;
}

const tarea = (id: string): Tarea => ({ id, orquestador: "orq", conversacion: "w" }) as unknown as Tarea;

const noApprovals: PendingApproval[] = [];
const cli = (agent: string) => `CLI ${agent}`;
const find = (list: ConversationInfo[], query: string, view = DEFAULT_SEARCH_VIEW, tareas: Tarea[] = []) =>
  searchConversations(
    list,
    [espacio("e1", "Proyecto Ñandú"), espacio("e2", "otro")],
    noApprovals,
    tareas,
    cli,
    view,
    query,
  ).map((hit) => hit.info.conversacion.id);

describe("normalizar y puntuar", () => {
  it("quita acentos y mayúsculas", () => {
    expect(normalize("Canción ÁÉÍÓÚ Ñandú")).toBe("cancion aeiou nandu");
  });

  it("empieza por < empieza una palabra < contiene", () => {
    expect(rank("revisar el diseno", "rev")).toBe(0);
    expect(rank("revisar el diseno", "dis")).toBe(1);
    expect(rank("revisar el diseno", "seno")).toBe(2);
    expect(rank("revisar el diseno", "xyz")).toBeNull();
    expect(rank("algo", "")).toBe(0);
  });

  it("varias palabras sueltas cuentan como coincidencia más débil", () => {
    expect(rank("arreglar el login roto", "login arreglar")).toBe(3);
    expect(rank("arreglar el login roto", "login nada")).toBeNull();
  });
});

describe("prefijos", () => {
  it("> y las palabras clave cambian de modo", () => {
    expect(detectPrefix(">ajustes")).toEqual({ mode: "commands", text: "ajustes" });
    expect(detectPrefix("> ajustes")).toEqual({ mode: "commands", text: "ajustes" });
    expect(detectPrefix("comandos:")).toEqual({ mode: "commands", text: "" });
    expect(detectPrefix("Archivos: lib.rs")).toEqual({ mode: "files", text: "lib.rs" });
    expect(detectPrefix("conversaciones:hola")).toEqual({ mode: "conversations", text: "hola" });
    expect(detectPrefix("proyectos: a")).toEqual({ mode: "projects", text: "a" });
  });

  it("acepta los prefijos en inglés", () => {
    expect(detectPrefix("commands:x")?.mode).toBe("commands");
    expect(detectPrefix("files:x")?.mode).toBe("files");
    expect(detectPrefix("conversations:x")?.mode).toBe("conversations");
    expect(detectPrefix("projects:x")?.mode).toBe("projects");
  });

  it("sin prefijo no cambia nada", () => {
    expect(detectPrefix("archivos")).toBeNull();
    expect(detectPrefix("hola > mundo")).toBeNull();
    expect(detectPrefix("")).toBeNull();
  });
});

describe("resaltado", () => {
  it("marca lo que coincide sin importar acentos", () => {
    expect(highlight("Revisión final", "revision")).toEqual([
      { text: "Revisión", match: true },
      { text: " final", match: false },
    ]);
  });

  it("sin consulta o sin coincidencia deja el texto entero", () => {
    expect(highlight("hola", "")).toEqual([{ text: "hola", match: false }]);
    expect(highlight("hola", "zz")).toEqual([{ text: "hola", match: false }]);
  });

  it("marca cada palabra suelta", () => {
    const marked = highlight("arreglar el login", "login arreglar")
      .filter((segment) => segment.match)
      .map((segment) => segment.text);
    expect(marked).toEqual(["arreglar", "login"]);
  });
});

describe("antigüedad", () => {
  const now = 10_000_000_000;
  it("es compacta", () => {
    expect(ageLabel(now, now - 5_000)).toBe("ahora");
    expect(ageLabel(now, now - 5 * 60_000)).toBe("5 min");
    expect(ageLabel(now, now - 3 * 3_600_000)).toBe("3 h");
    expect(ageLabel(now, now - 6 * 86_400_000)).toBe("6 d");
    expect(ageLabel(now, now - 21 * 86_400_000)).toBe("3 sem");
    expect(ageLabel(now, now - 90 * 86_400_000)).toBe("3 mes");
    expect(ageLabel(now, now - 800 * 86_400_000)).toBe("2 a");
    expect(ageLabel(now, now + 5_000)).toBe("ahora");
  });
});

describe("conversaciones", () => {
  const list = [
    info("a", "Revisar el diseño", "e1", { ms: 100 }),
    info("b", "Diseño de la barra", "e1", { ms: 300 }),
    info("c", "Otra cosa", "e2", { ms: 200 }),
    info("d", "El rediseño", "e2", { ms: 400 }),
  ];

  it("sin consulta salen todas, las más recientes primero", () => {
    expect(find(list, "")).toEqual(["d", "b", "c", "a"]);
  });

  it("ordena por título si se pide", () => {
    expect(find(list, "", { ...DEFAULT_SEARCH_VIEW, sort: "title" })).toEqual(["b", "d", "c", "a"]);
  });

  it("busca sin acentos y ordena por relevancia", () => {
    // «diseno»: empieza por (b), empieza una palabra (a), contiene (d).
    expect(find(list, "diseno")).toEqual(["b", "a", "d"]);
  });

  it("a igual relevancia respeta la ordenación elegida", () => {
    const same = [info("p", "Alfa uno", "e1", { ms: 1 }), info("q", "Alfa dos", "e1", { ms: 2 })];
    expect(find(same, "alfa")).toEqual(["q", "p"]);
    expect(find(same, "alfa", { ...DEFAULT_SEARCH_VIEW, sort: "title" })).toEqual(["q", "p"]);
    expect(find(same, "alfa u", { ...DEFAULT_SEARCH_VIEW, sort: "title" })).toEqual(["p"]);
  });

  it("también busca por el nombre del proyecto", () => {
    expect(find(list, "nandu")).toEqual(["b", "a"]);
    expect(find(list, "otro")).toEqual(["d", "c"]);
  });

  it("el título gana al proyecto a igual relevancia", () => {
    const mixed = [info("m", "algo", "e2", { ms: 900 }), info("n", "Otro asunto", "e1", { ms: 1 })];
    expect(find(mixed, "otro")).toEqual(["n", "m"]);
  });

  it("los filtros descartan lo que no cumple", () => {
    const many = [
      info("x", "uno", "e1", { sinVer: true }),
      info("y", "dos", "e1", { waiting: true }),
      info("w", "tres", "e1", { tarea: "t1" }),
    ];
    const tareas = [tarea("t1")];
    expect(find(many, "", { ...DEFAULT_SEARCH_VIEW, filterUnread: true }, tareas)).toEqual(["x"]);
    expect(find(many, "", { ...DEFAULT_SEARCH_VIEW, filterBlocked: true }, tareas)).toEqual(["y"]);
    expect(find(many, "", { ...DEFAULT_SEARCH_VIEW, filterHideWorkers: true }, tareas).sort()).toEqual(["x", "y"]);
    expect(find(many, "", DEFAULT_SEARCH_VIEW, tareas)).toHaveLength(3);
  });

  it("marca los workers con el nombre de su CLI", () => {
    const hits = searchConversations(
      [info("w", "tres", "e1", { tarea: "t1" })],
      [espacio("e1", "p")],
      noApprovals,
      [tarea("t1")],
      cli,
      DEFAULT_SEARCH_VIEW,
      "",
    );
    expect(hits[0].worker).toBe("CLI fake");
  });
});

describe("en los mensajes", () => {
  const hit = (conversation: string, fragmento: string, delUsuario = false): MessageHit => ({
    conversation,
    message: `${conversation}-${fragmento}`,
    del_usuario: delUsuario,
    fragmento,
  });
  const archivada = (base: ConversationInfo): ConversationInfo => ({
    ...base,
    conversacion: { ...base.conversacion, archivada: true },
  });
  const list = [info("a", "Uno", "e1"), info("b", "Dos", "e1"), info("c", "Tres", "e1"), archivada(info("z", "Vieja", "e1"))];
  const rows = (hits: MessageHit[], titleIds: string[] = []) =>
    messageRows(hits, list, new Set(titleIds), DEFAULT_SEARCH_VIEW);

  it("pregunta al núcleo desde 3 caracteres, sin contar los espacios de los lados", () => {
    expect(canSearchMessages("za")).toBe(false);
    expect(canSearchMessages("zan")).toBe(true);
    expect(canSearchMessages("  za  ")).toBe(false);
    expect(canSearchMessages(" z a ")).toBe(true);
    expect(canSearchMessages("   ")).toBe(false);
  });

  it("deja un resultado por conversación, el primero, con su fragmento y su autor", () => {
    const found = rows([hit("a", "primero", true), hit("b", "otro"), hit("a", "segundo")]);
    expect(found.map((row) => [row.conversation.conversacion.id, row.fragment, row.fromUser])).toEqual([
      ["a", "primero", true],
      ["b", "otro", false],
    ]);
  });

  it("quita las que ya salen por título, las desconocidas y las archivadas", () => {
    const found = rows([hit("a", "x"), hit("nadie", "x"), hit("z", "x"), hit("c", "x")], ["a"]);
    expect(found.map((row) => row.conversation.conversacion.id)).toEqual(["c"]);
  });

  it("como mucho 10", () => {
    const many = Array.from({ length: 15 }, (_, k) => info(`m${k}`, `Conv ${k}`, "e1"));
    const hits = many.map((conversation) => hit(conversation.conversacion.id, "x"));
    const found = messageRows(hits, many, new Set(), DEFAULT_SEARCH_VIEW);
    expect(found).toHaveLength(10);
    expect(found[9].conversation.conversacion.id).toBe("m9");
  });
});

describe("proyectos", () => {
  const project = (nombre: string, carpeta: string, lastMs: number) => ({
    espacio: espacio(nombre, nombre, carpeta),
    carpeta,
    lastMs,
    worktrees: [],
    branch: null,
  });
  const projects = [
    project("zeta", "C:\\a\\zeta", 5),
    project("alfa", "C:\\a\\alfa", 9),
    project("beta", "D:\\zeta-viejo", 1),
  ];

  it("sin consulta conserva el orden dado", () => {
    expect(searchProjects(projects, "").map((p) => p.espacio.nombre)).toEqual(["zeta", "alfa", "beta"]);
  });

  it("busca por nombre y por carpeta; el nombre gana", () => {
    expect(searchProjects(projects, "zeta").map((p) => p.espacio.nombre)).toEqual(["zeta", "beta"]);
    expect(searchProjects(projects, "viejo").map((p) => p.espacio.nombre)).toEqual(["beta"]);
  });
});

describe("comandos", () => {
  const commands = [
    { label: "Nueva conversación" },
    { label: "Ajustes" },
    { label: "Mostrar u ocultar la barra lateral" },
    { label: "Abrir terminal" },
  ];
  it("filtra sin acentos y pone antes lo que empieza por el texto", () => {
    expect(searchCommands(commands, "")).toHaveLength(4);
    expect(searchCommands(commands, "conversacion").map((c) => c.label)).toEqual(["Nueva conversación"]);
    expect(searchCommands(commands, "a")[0].label).toBe("Ajustes");
    expect(searchCommands(commands, "nada")).toEqual([]);
  });
});

describe("archivos", () => {
  const entry = (path: string): FileEntry => {
    const at = path.lastIndexOf("/");
    const name = path.slice(at + 1);
    return {
      root: "r1",
      rootPath: "C:\\p",
      path,
      name,
      dir: at < 0 ? "" : path.slice(0, at),
      key: normalize(path),
      nameKey: normalize(name),
    };
  };
  const files = ["src/App.tsx", "src/search.ts", "docs/guia/Búsqueda.md", "README.md", "src/lib/app-state.ts"].map(
    entry,
  );

  it("prioriza el nombre sobre la ruta", () => {
    expect(searchFiles(files, "app").map((f) => f.path)).toEqual(["src/App.tsx", "src/lib/app-state.ts"]);
    expect(searchFiles(files, "src").map((f) => f.path)[0]).toBe("src/App.tsx");
  });

  it("ignora acentos y mayúsculas", () => {
    expect(searchFiles(files, "busqueda").map((f) => f.path)).toEqual(["docs/guia/Búsqueda.md"]);
  });

  it("la coincidencia difusa acepta letras en orden", () => {
    expect(fileScore(entry("src/search.ts"), "srch")).toBe(4);
    expect(fileScore(entry("src/search.ts"), "sts")).toBe(4);
    expect(fileScore(entry("src/lib/search.ts"), "slst")).toBe(5);
    expect(fileScore(entry("src/search.ts"), "zzz")).toBeNull();
  });

  it("acepta rutas con barras invertidas", () => {
    expect(searchFiles(files, "guia\\b").map((f) => f.path)).toEqual(["docs/guia/Búsqueda.md"]);
  });

  it("respeta el límite", () => {
    expect(searchFiles(files, "", 2)).toHaveLength(2);
  });

  it("salta carpetas de dependencias, compilación y ocultas", () => {
    for (const name of [".git", "node_modules", "target", "dist", "build", ".next", ".venv", "__pycache__", ".cache"]) {
      expect(skipFolder(name)).toBe(true);
    }
    expect(skipFolder("src")).toBe(false);
    expect(skipFolder("targets")).toBe(false);
  });
});

describe("indexar", () => {
  const dir = (nombre: string): DirEntry => ({ nombre, carpeta: true, bytes: 0 });
  const file = (nombre: string): DirEntry => ({ nombre, carpeta: false, bytes: 1 });
  const tree: Record<string, DirEntry[]> = {
    "": [dir("src"), dir("node_modules"), dir(".git"), file("README.md")],
    src: [dir("lib"), file("main.ts")],
    "src/lib": [file("util.ts")],
    node_modules: [file("nope.js")],
  };
  const lister =
    (log: string[] = []): ListFolder =>
    async (_root, path) => {
      log.push(path);
      return { entries: tree[path] ?? [], recortado: false };
    };
  const run = async (list: ListFolder, limits?: Parameters<typeof indexFiles>[4]) => {
    let last = { files: [] as FileEntry[], truncated: false, done: false };
    await indexFiles([{ id: "r1", ruta: "C:\\p" }], list, { cancelled: false }, (p) => (last = p), limits);
    return last;
  };

  it("recorre en anchura y salta lo que no toca", async () => {
    const log: string[] = [];
    const result = await run(lister(log));
    expect(result.done).toBe(true);
    expect(result.truncated).toBe(false);
    expect(result.files.map((f) => f.path).sort()).toEqual(["README.md", "src/lib/util.ts", "src/main.ts"]);
    expect(log).toEqual(["", "src", "src/lib"]);
    const util = result.files.find((f) => f.name === "util.ts");
    expect(util?.dir).toBe("src/lib");
    expect(util?.root).toBe("r1");
  });

  it("para en el límite de archivos y lo dice", async () => {
    const result = await run(lister(), { depth: 8, files: 2, requests: 8 });
    expect(result.files).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("para en la profundidad máxima y lo dice", async () => {
    const result = await run(lister(), { depth: 1, files: 100, requests: 8 });
    expect(result.files.map((f) => f.path).sort()).toEqual(["README.md", "src/main.ts"]);
    expect(result.truncated).toBe(true);
  });

  it("no pide más de las peticiones permitidas a la vez", async () => {
    let live = 0;
    let peak = 0;
    const wide: ListFolder = async (_root, path) => {
      live += 1;
      peak = Math.max(peak, live);
      await new Promise((done) => setTimeout(done, 2));
      live -= 1;
      if (path === "") return { entries: Array.from({ length: 30 }, (_, i) => dir(`d${i}`)), recortado: false };
      return { entries: [file("a.txt")], recortado: false };
    };
    const result = await run(wide, { depth: 8, files: 5000, requests: 8 });
    expect(result.files).toHaveLength(30);
    expect(peak).toBeLessThanOrEqual(8);
    expect(peak).toBeGreaterThan(1);
  });

  it("cancelar deja de avisar", async () => {
    const signal = { cancelled: false };
    let calls = 0;
    const slow: ListFolder = async (_root, path) => {
      await new Promise((done) => setTimeout(done, 5));
      return path === ""
        ? { entries: [dir("a"), file("x")], recortado: false }
        : { entries: [file("y")], recortado: false };
    };
    await indexFiles([{ id: "r", ruta: "p" }], slow, signal, () => {
      calls += 1;
      signal.cancelled = true;
    });
    expect(calls).toBe(1);
  });

  it("una carpeta recortada o con error marca el índice como incompleto", async () => {
    const cut = await run(async (_root, path) => ({ entries: path === "" ? [file("a")] : [], recortado: true }));
    expect(cut.truncated).toBe(true);
    const failing = await run(async () => null);
    expect(failing.files).toEqual([]);
    expect(failing.truncated).toBe(true);
    expect(failing.done).toBe(true);
  });
});

describe("la vista se recuerda", () => {
  const store: Record<string, string> = {};
  beforeEach(() => {
    for (const key of Object.keys(store)) delete store[key];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("por defecto no filtra y ordena por actividad", () => {
    expect(loadSearchView()).toEqual(DEFAULT_SEARCH_VIEW);
    expect(hasFilters(DEFAULT_SEARCH_VIEW)).toBe(false);
  });

  it("guarda y recupera, e ignora lo que no entiende", () => {
    saveSearchView({ sort: "title", filterUnread: true, filterBlocked: false, filterHideWorkers: true });
    expect(loadSearchView()).toEqual({
      sort: "title",
      filterUnread: true,
      filterBlocked: false,
      filterHideWorkers: true,
    });
    expect(hasFilters(loadSearchView())).toBe(true);
    localStorage.setItem("af.buscar.vista", JSON.stringify({ sort: 3, filterUnread: "sí" }));
    expect(loadSearchView()).toEqual(DEFAULT_SEARCH_VIEW);
    localStorage.setItem("af.buscar.vista", "{roto");
    expect(loadSearchView()).toEqual(DEFAULT_SEARCH_VIEW);
  });
});
