import { describe, expect, it } from "vitest";
import type { AgenteSesionInfo } from "./generated/AgenteSesionInfo";
import type { Conversacion } from "./generated/Conversacion";
import type { ModoInfo } from "./generated/ModoInfo";
import type { ProviderInfo } from "./generated/ProviderInfo";
import {
  activePreset,
  agentNeedsConfirmation,
  composerModeButtonLabel,
  confirmationFor,
  nextClaudeShiftTabPreset,
  nextOpenCodeTabAgent,
  planCoordinationWarning,
  presetForAgent,
  presetIdFor,
} from "./permissions";

const preset = (
  id: string,
  etiqueta: string,
  modo: ModoInfo["modo"],
  over: Partial<ModoInfo> = {},
): ModoInfo => ({
  id,
  etiqueta,
  modo,
  cobertura: id,
  descripcion: `${etiqueta} descripción`,
  barrera: true,
  pide_confirmacion: modo === "acceso_total",
  ...over,
});

/** Los cinco de Claude Desktop, en el orden del manifiesto. */
const claude = (): ModoInfo[] => [
  preset("plan", "Plan", "solo_lectura"),
  preset("manual", "Manual", "preguntar"),
  preset("accept_edits", "Accept edits", "aceptar_ediciones"),
  preset("auto", "Auto", "automatico", { barrera: false }),
  preset("bypass_permissions", "Bypass permissions", "acceso_total", { barrera: false }),
];

const opencode = (): ModoInfo[] => [
  preset("plan", "Plan", "solo_lectura"),
  preset("ask", "Ask", "preguntar"),
  preset("allow_edits", "Allow edits", "aceptar_ediciones"),
  preset("allow_all", "Allow all", "acceso_total", { barrera: false }),
];

const agy = (): ModoInfo[] => [
  preset("plan", "Plan (solo por prompt)", "solo_lectura", { barrera: false }),
  preset("turbo", "Turbo (Bypass)", "preguntar", { barrera: false, pide_confirmacion: false }),
];

const provider = (over: Partial<ProviderInfo>): ProviderInfo => ({
  id: "claude",
  nombre: "Claude",
  letra: "C",
  color: "#000",
  estado: "disponible",
  detalle: null,
  login: "claude",
  aviso: null,
  tarjetas: true,
  informa_limites: true,
  modelos: [],
  esfuerzos_predeterminado: [],
  origen_modelos: "cli",
  modos: [],
  agentes_sesion: [],
  limites: [],
  limites_ms: null,
  donde: { tipo: "automatico" },
  ejecuta_en: null,
  admite_wsl: true,
  clave: null,
  version_cli: null,
  comandos: [],
  novedad: null,
  admite_steer: false,
  ...over,
});

const agentes = (): AgenteSesionInfo[] => [
  { id: "build", nombre: "Build", descripcion: "Edita y ejecuta con los permisos elegidos." },
  { id: "plan", nombre: "Plan", descripcion: "Planifica y lee sin editar." },
  { id: "revisor", nombre: "Revisor", descripcion: "Revisa y comenta." },
];

const conversation = (over: Partial<Conversacion>): Conversacion =>
  ({
    agente: "claude",
    forma_trabajo: "directo",
    modo_permisos: "preguntar",
    preajuste_permisos: "manual",
    agente_sesion: null,
    ...over,
  }) as Conversacion;

describe("preajuste activo", () => {
  it("usa el preajuste guardado por id y, si ya no existe, el primero de su categoría", () => {
    const modos = claude();
    expect(activePreset({ ...provider({}), modos }, conversation({ preajuste_permisos: "auto" }))?.id).toBe("auto");
    expect(activePreset({ ...provider({}), modos }, conversation({ preajuste_permisos: "borrado" }))?.id).toBe("manual");
    expect(
      activePreset({ ...provider({}), modos }, conversation({ preajuste_permisos: null, modo_permisos: "solo_lectura" }))
        ?.id,
    ).toBe("plan");
  });
});

describe("etiqueta del botón de permisos", () => {
  it("compone agente y preajuste nativo en un proveedor con agentes de sesión", () => {
    const p = provider({ id: "opencode", modos: opencode(), agentes_sesion: agentes() });
    expect(
      composerModeButtonLabel(p, conversation({ agente: "opencode", agente_sesion: "build", modo_permisos: "preguntar", preajuste_permisos: "ask" })),
    ).toBe("Build · Ask");
    expect(
      composerModeButtonLabel(
        p,
        conversation({ agente: "opencode", agente_sesion: "revisor", modo_permisos: "aceptar_ediciones", preajuste_permisos: "allow_edits" }),
      ),
    ).toBe("Revisor · Allow edits");
    expect(
      composerModeButtonLabel(p, conversation({ agente: "opencode", agente_sesion: "plan", modo_permisos: "solo_lectura", preajuste_permisos: "plan" })),
    ).toBe("Plan");
  });

  it("en los demás proveedores usa el nombre nativo y, sin proveedor, la categoría", () => {
    const p = provider({ modos: claude() });
    expect(composerModeButtonLabel(p, conversation({ preajuste_permisos: "accept_edits", modo_permisos: "aceptar_ediciones" }))).toBe(
      "Accept edits",
    );
    expect(composerModeButtonLabel(undefined, conversation({ preajuste_permisos: null, modo_permisos: "automatico" }))).toBe(
      "Automático",
    );
  });
});

describe("atajos", () => {
  it("Shift+Tab en Claude rota Manual, Accept edits, Plan y Auto sin entrar nunca en Bypass permissions", () => {
    const modos = claude();
    const order: string[] = [];
    let current = "manual";
    for (let step = 0; step < 4; step += 1) {
      const next = nextClaudeShiftTabPreset(modos, current);
      expect(next).toBeDefined();
      expect(next?.pide_confirmacion).toBe(false);
      expect(next?.modo).not.toBe("acceso_total");
      order.push(next!.id);
      current = next!.id;
    }
    expect(order).toEqual(["accept_edits", "plan", "auto", "manual"]);
    expect(order).not.toContain("bypass_permissions");
  });

  it("Tab en OpenCode rota Build, Plan y el agente personalizado", () => {
    const list = agentes();
    expect(nextOpenCodeTabAgent(list, null)?.id).toBe("build");
    expect(nextOpenCodeTabAgent(list, "build")?.id).toBe("plan");
    expect(nextOpenCodeTabAgent(list, "plan")?.id).toBe("revisor");
    expect(nextOpenCodeTabAgent(list, "revisor")?.id).toBe("build");
    expect(nextOpenCodeTabAgent([], "build")).toBeUndefined();
  });

  it("no mete en la rotación de Claude ningún preajuste que no sea de Claude Desktop", () => {
    const modos = [...claude(), preset("perfil_seguro", "Perfil seguro", "preguntar")];
    expect(nextClaudeShiftTabPreset(modos, "auto")?.id).toBe("manual");
  });

  it("al salir de Plan con Tab vuelve al último de escritura solo si no pide confirmación", () => {
    const modos = opencode();
    expect(presetForAgent(modos, "plan", modos[1])?.id).toBe("plan");
    expect(presetForAgent(modos, "build", modos[2])?.id).toBe("allow_edits");
    expect(presetForAgent(modos, "build", modos[3])?.id).toBe("ask");
    expect(presetForAgent(modos, "build", modos[0])?.id).toBe("ask");
    expect(presetForAgent(modos, "revisor", undefined)?.id).toBe("ask");
    expect(agentNeedsConfirmation("build")).toBe(false);
    expect(agentNeedsConfirmation("plan")).toBe(false);
    expect(agentNeedsConfirmation("revisor")).toBe(true);
  });

  it("no reutiliza el preajuste de otra CLI al cambiar de proveedor", () => {
    // La conversación venía de Claude (`manual`) y ahora es OpenCode: ese id no existe aquí.
    const claudeManual = claude()[1];
    expect(presetForAgent(opencode(), "build", claudeManual)?.id).toBe("ask");
  });

  it("solo manda al núcleo el id de un preajuste que el proveedor anuncia", () => {
    const p = provider({ modos: claude() });
    expect(presetIdFor(p, p.modos[1])).toBe("manual");
    const respaldo = { ...claude()[1], id: "preguntar" };
    expect(presetIdFor(p, respaldo)).toBeNull();
    expect(presetIdFor(undefined, respaldo)).toBeNull();
  });
});

describe("aviso de coordinación en Plan", () => {
  it("aparece al coordinar en solo lectura y apunta al preajuste canónico de Preguntar", () => {
    const p = provider({ modos: claude() });
    const conv = conversation({ forma_trabajo: "orquestar", modo_permisos: "solo_lectura", preajuste_permisos: "plan" });
    const warning = planCoordinationWarning(conv, p);
    expect(warning?.message).toBe("En modo Plan, el coordinador no puede delegar tareas.");
    expect(warning?.targetPreset.id).toBe("manual");
    expect(warning?.targetAgent).toBeNull();
    expect(planCoordinationWarning({ ...conv, forma_trabajo: "anthill" }, p)?.targetPreset.id).toBe("manual");
  });

  it("también avisa en Anthill y elige build en OpenCode", () => {
    const p = provider({ id: "opencode", modos: opencode(), agentes_sesion: agentes() });
    const warning = planCoordinationWarning(
      conversation({ agente: "opencode", forma_trabajo: "anthill", modo_permisos: "solo_lectura", preajuste_permisos: "plan" }),
      p,
    );
    expect(warning?.targetPreset.id).toBe("ask");
    expect(warning?.targetAgent).toBe("build");
  });

  it("no aparece en Directo, ni fuera de solo lectura, ni sin un preajuste al que cambiar", () => {
    const p = provider({ modos: claude() });
    expect(planCoordinationWarning(conversation({ forma_trabajo: "directo", modo_permisos: "solo_lectura" }), p)).toBeNull();
    expect(planCoordinationWarning(conversation({ forma_trabajo: "orquestar", modo_permisos: "preguntar" }), p)).toBeNull();
    expect(planCoordinationWarning(conversation({ forma_trabajo: "orquestar", modo_permisos: "solo_lectura" }), undefined)).toBeNull();
  });

  it("confirma lo que pide confirmación, también sin proveedor cargado", () => {
    const acp = provider({ id: "opencode", modos: opencode(), agentes_sesion: agentes() });
    expect(confirmationFor(acp, "preguntar", "ask", null)).toBeNull();
    expect(confirmationFor(acp, "acceso_total", "allow_all", null)).toMatchObject({
      label: "Allow all",
      preset: "allow_all",
    });
    // Sin proveedor no hay preajuste que mirar: el acceso total se sigue confirmando, como siempre, y el
    // diálogo dice qué concede aunque no haya descripción en el manifiesto.
    expect(confirmationFor(undefined, "acceso_total", null, null)).toMatchObject({
      label: "Acceso total",
      description: "Podrá escribir y ejecutar cualquier cosa sin preguntar.",
      confirm: "Dar acceso total",
    });
    expect(confirmationFor(acp, "acceso_total", "allow_all", null)?.confirm).toBe("Dar acceso total");
    expect(confirmationFor(undefined, "preguntar", null, null)).toBeNull();
    expect(confirmationFor(acp, "preguntar", "ask", "revisor")).toMatchObject({
      label: "Revisor · Ask",
      agent: "revisor",
      confirm: "Usar Revisor",
    });
    expect(confirmationFor(acp, "preguntar", "ask", "build")).toBeNull();
  });

  it("en Agy repite el aviso permanente del manifiesto", () => {
    const aviso = "Agy no pregunta antes de actuar.";
    const p = provider({ id: "agy", aviso, modos: agy() });
    const warning = planCoordinationWarning(
      conversation({ agente: "agy", forma_trabajo: "orquestar", modo_permisos: "solo_lectura", preajuste_permisos: "plan" }),
      p,
    );
    expect(warning?.targetPreset.etiqueta).toBe("Turbo (Bypass)");
    expect(warning?.notice).toBe(aviso);
  });
});
