import { describe, expect, it } from "vitest";
import type { ComandoProveedor } from "./generated/ComandoProveedor";
import type { TextoGuardado } from "./generated/TextoGuardado";
import { buildSlashPickerItems, mergeProviderCommands, unknownCodexSlash } from "./providerCommands";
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
