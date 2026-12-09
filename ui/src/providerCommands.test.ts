import { describe, expect, it } from "vitest";
import type { ComandoProveedor } from "./generated/ComandoProveedor";
import type { TextoGuardado } from "./generated/TextoGuardado";
import {
  buildSlashPickerItems,
  mergeProviderCommands,
  resolveComposerSlashAction,
  slashRowExecutesOnEnter,
  unknownCodexSlash,
  type PickedSlashCommand,
} from "./providerCommands";
import { applyTrigger, findTrigger } from "./triggers";

const comando = (nombre: string, extra: Partial<ComandoProveedor> = {}): ComandoProveedor => ({
  nombre,
  descripcion: "",
  pista_argumentos: "",
  integrado: false,
  accion: "enviar_texto",
  ruta_skill: null,
  ...extra,
});

const guardado = (nombre: string, extra: Partial<TextoGuardado> = {}): TextoGuardado => ({
  id: "id-" + nombre,
  tipo: "comando",
  nombre,
  descripcion: "",
  texto: "haz " + nombre,
  espacio: null,
  ...extra,
});

describe("mergeProviderCommands", () => {
  it("el de proyecto sustituye al global del mismo nombre y el resultado va ordenado", () => {
    const merged = mergeProviderCommands(
      [comando("zeta"), comando("revisar", { descripcion: "global" })],
      [comando("revisar", { descripcion: "del proyecto" }), comando("alfa")],
    );
    expect(merged.map((cmd) => cmd.nombre)).toEqual(["alfa", "revisar", "zeta"]);
    expect(merged.find((cmd) => cmd.nombre === "revisar")?.descripcion).toBe("del proyecto");
  });

  it("un integrado de la CLI nunca queda tapado por el de proyecto", () => {
    const merged = mergeProviderCommands(
      [comando("compact", { integrado: true, descripcion: "integrado" })],
      [comando("compact", { descripcion: "del repo" })],
    );
    expect(merged).toEqual([comando("compact", { integrado: true, descripcion: "integrado" })]);
  });

  it("anthill queda fuera venga de donde venga", () => {
    const merged = mergeProviderCommands(
      [comando("anthill"), comando("compact")],
      [comando("anthill"), comando("review")],
    );
    expect(merged.map((cmd) => cmd.nombre)).toEqual(["compact", "review"]);
  });
});

describe("buildSlashPickerItems", () => {
  const providerCommands = [
    comando("compact", { descripcion: "Compacta la conversación", pista_argumentos: "[instrucciones]", integrado: true }),
    comando("config", { descripcion: "Ajustes de la CLI", accion: "abrir_tui", integrado: true }),
    comando("review", { descripcion: "Revisa los cambios" }),
  ];
  const savedCommands = [guardado("review", { descripcion: "Mi revisión guardada" }), guardado("usa")];

  it("ordena anthill, proveedor y AgentForge, con la pista y la insignia de terminal", () => {
    const rows = buildSlashPickerItems({ providerName: "Claude", providerCommands, savedCommands, query: "" });
    expect(rows.map((row) => row.label)).toEqual(["/anthill", "/compact", "/config", "/review", "/review", "/usa"]);
    expect(rows.map((row) => row.group)).toEqual([undefined, "Claude", "Claude", "Claude", "AgentForge", "AgentForge"]);
    expect(rows[1]).toMatchObject({ id: "prov:compact", name: "compact", hint: "[instrucciones]", origin: "proveedor" });
    expect(rows[2]).toMatchObject({ badge: "Terminal", accion: "abrir_tui" });
    expect(rows[4]).toMatchObject({ id: "af:id-review", name: "review", origin: "agent_forge" });
  });

  it("una colisión se muestra dos veces, una por grupo (D1)", () => {
    const rows = buildSlashPickerItems({ providerName: "Codex", providerCommands, savedCommands, query: "rev" });
    const review = rows.filter((row) => row.name === "review");
    expect(review.map((row) => row.origin)).toEqual(["proveedor", "agent_forge"]);
    expect(review.map((row) => row.group)).toEqual(["Codex", "AgentForge"]);
  });

  it("primero los que empiezan por lo escrito y después los que lo contienen", () => {
    const rows = buildSlashPickerItems({
      providerName: "Claude",
      providerCommands: [
        comando("revisar", { descripcion: "Mira el código" }),
        comando("usa", { descripcion: "Revisa todo" }),
      ],
      savedCommands: [],
      query: "rev",
    });
    expect(rows.map((row) => row.name)).toEqual(["revisar", "usa"]);
  });

  it("sin encaje no hay fila de anthill", () => {
    const rows = buildSlashPickerItems({ providerName: "Claude", providerCommands, savedCommands, query: "zzz" });
    expect(rows).toEqual([]);
  });

  it("elegir la fila deja barra y nombre, sin duplicar la barra", () => {
    const rows = buildSlashPickerItems({ providerName: "Claude", providerCommands, savedCommands, query: "com" });
    const row = rows.find((candidate) => candidate.name === "compact");
    expect(row).toBeDefined();
    const text = "/com";
    const trigger = findTrigger(text, text.length, ["/"]);
    expect(trigger).not.toBeNull();
    const result = applyTrigger(text, trigger!, text.length, row!.name);
    expect(result.text).toBe("/compact ");
  });
});

describe("unknownCodexSlash", () => {
  const providerCommands = [comando("compact"), comando("review")];
  const savedCommands = [guardado("usa")];
  const caso = (providerId: string, text: string) =>
    unknownCodexSlash({ providerId, text, providerCommands, savedCommands });

  it("detecta la errata en Codex y la devuelve con su token", () => {
    expect(caso("codex", "/compcat")).toBe("/compcat");
    expect(caso("codex", "/errata con argumentos")).toBe("/errata");
    expect(caso("codex", "  /errata")).toBe("/errata");
  });

  it("en Claude y en OpenCode no avisa: el texto pasa tal cual", () => {
    expect(caso("claude", "/compcat")).toBeNull();
    expect(caso("opencode", "/compcat")).toBeNull();
  });

  it("no avisa si el comando existe, es anthill o no empieza el mensaje", () => {
    expect(caso("codex", "/compact")).toBeNull();
    expect(caso("codex", "/usa ya")).toBeNull();
    expect(caso("codex", "/anthill")).toBeNull();
    expect(caso("codex", "hola /errata")).toBeNull();
    expect(caso("codex", "/")).toBeNull();
    expect(caso("codex", "sin barra")).toBeNull();
  });
});

describe("resolveComposerSlashAction", () => {
  const claude = [
    comando("compact", { integrado: true }),
    comando("model", { integrado: true, accion: "control_local" }),
    comando("effort", { integrado: true, accion: "control_local" }),
    comando("clear", { integrado: true, accion: "control_local" }),
    comando("rename", { integrado: true, accion: "control_local" }),
  ];
  const codex = [
    comando("compact", { integrado: true, accion: "rpc_proveedor" }),
    comando("review", { integrado: true, accion: "rpc_proveedor" }),
    comando("undo", { integrado: true, accion: "rpc_proveedor" }),
    comando("model", { integrado: true, accion: "control_local" }),
    comando("permissions", { integrado: true, accion: "control_local" }),
    comando("plan", { integrado: true, accion: "control_local" }),
    comando("fork", { integrado: true, accion: "control_local" }),
    comando("clear", { integrado: true, accion: "control_local" }),
    comando("new", { integrado: true, accion: "control_local" }),
    comando("rename", { integrado: true, accion: "control_local" }),
  ];
  const modelos = ["sonnet", "opus", "haiku"];
  const niveles = ["low", "medium", "high", "xhigh", "max"];
  const elegida = (name: string, extra: Partial<PickedSlashCommand> = {}): PickedSlashCommand => ({
    name,
    source: "proveedor",
    accion: "control_local",
    ruta_skill: null,
    ...extra,
  });

  it("sin argumentos, las de control abren su selector o enfocan el título", () => {
    expect(resolveComposerSlashAction("/model", "claude", claude)).toEqual({ type: "open_model_picker" });
    expect(resolveComposerSlashAction("/models", "opencode", [])).toEqual({ type: "open_model_picker" });
    expect(resolveComposerSlashAction("/permissions", "codex", codex)).toEqual({ type: "open_permission_picker" });
    expect(resolveComposerSlashAction("/effort", "claude", claude)).toEqual({ type: "open_effort_picker" });
    expect(resolveComposerSlashAction("/rename", "claude", claude)).toEqual({ type: "focus_title" });
  });

  it("/model con un id exacto disponible lo aplica; con otro, avisa sin gastar el turno", () => {
    expect(resolveComposerSlashAction("/model opus", "claude", claude, { models: modelos })).toEqual({
      type: "set_model",
      model: "opus",
    });
    expect(resolveComposerSlashAction("/model opusx", "claude", claude, { models: modelos })).toEqual({
      type: "notice",
      message: "No hay un modelo «opusx» disponible.",
    });
    expect(resolveComposerSlashAction("/model Opus", "claude", claude, { models: modelos }).type).toBe("notice");
  });

  it("/effort con un nivel del modelo actual lo aplica, y auto lo quita", () => {
    expect(resolveComposerSlashAction("/effort high", "claude", claude, { effortLevels: niveles })).toEqual({
      type: "set_effort",
      effort: "high",
    });
    expect(resolveComposerSlashAction("/effort auto", "claude", claude, { effortLevels: niveles })).toEqual({
      type: "set_effort",
      effort: null,
    });
    expect(resolveComposerSlashAction("/effort inventado", "claude", claude, { effortLevels: niveles })).toEqual({
      type: "notice",
      message: "«inventado» no es un nivel de esfuerzo del modelo actual.",
    });
  });

  it("/plan solo cambia el preajuste en Codex y en OpenCode", () => {
    expect(resolveComposerSlashAction("/plan", "codex", codex)).toEqual({ type: "set_plan" });
    expect(resolveComposerSlashAction("/plan", "opencode", codex)).toEqual({ type: "set_plan" });
    expect(resolveComposerSlashAction("/plan", "claude", claude)).toEqual({ type: "text" });
    expect(resolveComposerSlashAction("/plan", "claude", [])).toEqual({ type: "text" });
  });

  it("/clear y /new piden conversación nueva; /rename con título lo trae entero", () => {
    expect(resolveComposerSlashAction("/clear", "claude", claude)).toEqual({ type: "new_conversation" });
    expect(resolveComposerSlashAction("/new", "codex", codex)).toEqual({ type: "new_conversation" });
    expect(resolveComposerSlashAction("/rename Nuevo nombre", "claude", claude)).toEqual({
      type: "rename",
      title: "Nuevo nombre",
    });
    expect(resolveComposerSlashAction("/rename  Mi hilo  ", "codex", codex)).toEqual({
      type: "rename",
      title: "Mi hilo",
    });
  });

  it("/fork clasificado como control local pide bifurcar desde el último mensaje", () => {
    expect(resolveComposerSlashAction("/fork", "codex", codex)).toEqual({ type: "fork" });
  });

  it("las RPC del catálogo se convierten en acción del proveedor, con sus argumentos", () => {
    expect(resolveComposerSlashAction("/compact enfócate en tests", "codex", codex)).toEqual({
      type: "rpc",
      action: { kind: "compact", instructions: "enfócate en tests" },
    });
    expect(resolveComposerSlashAction("/compact", "codex", codex)).toEqual({
      type: "rpc",
      action: { kind: "compact", instructions: null },
    });
    expect(resolveComposerSlashAction("/review rama-x", "codex", codex)).toEqual({
      type: "rpc",
      action: { kind: "review", target: "rama-x" },
    });
    expect(resolveComposerSlashAction("/review", "codex", codex)).toEqual({
      type: "rpc",
      action: { kind: "review", target: null },
    });
    expect(resolveComposerSlashAction("/undo", "codex", codex)).toEqual({
      type: "rpc",
      action: { kind: "undo_turn" },
    });
  });

  it("la fila de AgentForge elegida a propósito nunca se intercepta (D1)", () => {
    const guardado: PickedSlashCommand = { name: "compact", source: "agent_forge", accion: "enviar_texto", ruta_skill: null };
    expect(resolveComposerSlashAction("/compact ya", "codex", codex, { picked: guardado })).toEqual({ type: "text" });
    const guardadoModel: PickedSlashCommand = { name: "model", source: "agent_forge", accion: "enviar_texto", ruta_skill: null };
    expect(resolveComposerSlashAction("/model", "claude", claude, { picked: guardadoModel, models: modelos })).toEqual({
      type: "text",
    });
  });

  it("lo enviar_texto y lo de solo terminal siguen siendo texto, aunque el nombre suene a control", () => {
    // /compact de Claude llega como enviar_texto: lo interpreta la propia CLI.
    expect(resolveComposerSlashAction("/compact", "claude", claude)).toEqual({ type: "text" });
    expect(
      resolveComposerSlashAction("/config", "claude", [comando("config", { accion: "abrir_tui", integrado: true })]),
    ).toEqual({ type: "text" });
    // Un comando de repositorio llamado model no es el integrado: no se secuestra.
    expect(resolveComposerSlashAction("/model", "claude", [comando("model")], { picked: elegida("model", { accion: "enviar_texto" }) })).toEqual({
      type: "text",
    });
  });

  it("sin catálogo, lo tecleado a mano de control local funciona por nombre; lo RPC no", () => {
    expect(resolveComposerSlashAction("/model", "claude", [])).toEqual({ type: "open_model_picker" });
    expect(resolveComposerSlashAction("/clear", "opencode", [])).toEqual({ type: "new_conversation" });
    expect(resolveComposerSlashAction("/compact", "codex", [])).toEqual({ type: "text" });
    expect(resolveComposerSlashAction("/errata", "codex", codex)).toEqual({ type: "text" });
    expect(resolveComposerSlashAction("hola /model", "claude", claude)).toEqual({ type: "text" });
    expect(resolveComposerSlashAction("/", "claude", claude)).toEqual({ type: "text" });
  });

  it("Enter ejecuta solo las filas de control local del proveedor", () => {
    const rows = buildSlashPickerItems({
      providerName: "Codex",
      providerCommands: codex,
      savedCommands: [guardado("compact")],
      query: "",
    });
    const byLabel = (label: string) => rows.find((row) => row.label === label)!;
    expect(slashRowExecutesOnEnter(byLabel("/model"))).toBe(true);
    expect(slashRowExecutesOnEnter(byLabel("/fork"))).toBe(true);
    expect(slashRowExecutesOnEnter(byLabel("/compact"))).toBe(false);
    expect(rows.filter((row) => row.origin === "agent_forge").every((row) => !slashRowExecutesOnEnter(row))).toBe(true);
    expect(slashRowExecutesOnEnter(rows[0])).toBe(false);
  });
});
