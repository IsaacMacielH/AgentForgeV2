// Ajustes (inventory.md, 11): un diálogo de 1024 px, como mucho el 80 % del alto, con la navegación de 200 px
// a la izquierda (la que mide 30-settings-appearance.png; inventory.md dice 240), el cierre arriba a la derecha y cada sección en tarjetas de filas con separadores.
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ArgumentosProveedor } from "./generated/ArgumentosProveedor";
import type { Avisos } from "./generated/Avisos";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { Concesion } from "./generated/Concesion";
import type { Efecto } from "./generated/Efecto";
import type { Espacio } from "./generated/Espacio";
import type { ModeloAuxiliar } from "./generated/ModeloAuxiliar";
import type { ModeloReserva } from "./generated/ModeloReserva";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Rol } from "./generated/Rol";
import type { ServidorMcp } from "./generated/ServidorMcp";
import type { Sujeto } from "./generated/Sujeto";
import type { TextoGuardado } from "./generated/TextoGuardado";
import { miniSetShortcut, miniToggle, send } from "./core";
import { IconClose, IconTrash } from "./icons";
import { MINI_SHORTCUT_KEY } from "./miniChatView";
import { grantScope, grantSubject, MODES } from "./permissions";
import {
  limitsLine,
  originLabel,
  placeOf,
  placeOptions,
  placeValue,
  providerNotice,
  stateLabel,
} from "./picker";
import { saveSteps, type Steps, useSteps } from "./prefs";
import { saveSpeech, speak, useSpeechPrefs, voices } from "./speech";
import { ApiKeySetting } from "./ApiKeySetting";
import { McpSettings } from "./McpSettings";
import { ProviderArgsSetting } from "./ProviderArgsSetting";
import { ProviderNews } from "./ProviderNews";
import { providerArgsFor } from "./providerArgs";
import { ProjectSettings } from "./ProjectSettings";
import { RolesSettings } from "./RolesSettings";
import { SkillsSettings } from "./SkillsSettings";
import { SavedTextsSettings } from "./SavedTextsSettings";
import { ShortcutsSettings } from "./ShortcutsSettings";
import { UsageSettings } from "./UsageSettings";
import { saveMotion, useMotion } from "./theme/motion";
import {
  DEFAULT_PRESET,
  importedPresets,
  type Mode,
  type Preset,
  presetsFor,
  saveImportedPresets,
} from "./theme/presets";
import { importVsCodeTheme } from "./theme/importTheme";
import { saveTheme, type ThemeMode, useTheme } from "./theme/theme";
import type { Versions } from "./store";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { useToast } from "./ui/Toast";

const cell = "border-b border-border px-3 py-2 text-left align-top text-base";

type Kind = "comando" | "herramienta" | "ruta_lectura" | "ruta_escritura";

export type SettingsSection =
  | "permisos"
  | "avisos"
  | "apariencia"
  | "voz"
  | "atajos"
  | "roles"
  | "skills"
  | "proyectos"
  | "comandos"
  | "proveedores"
  | "mcp"
  | "uso"
  | "version";

const SECTIONS: { id: SettingsSection; label: string; description: string }[] = [
  {
    id: "permisos",
    label: "Permisos",
    description: "Las reglas que valen en todas las conversaciones, y lo que hace cada modo en cada CLI.",
  },
  { id: "avisos", label: "Notificaciones", description: "Cuándo te avisa AgentForge con la ventana sin foco o cerrada." },
  { id: "apariencia", label: "Apariencia", description: "Cómo se ve la ventana." },
  { id: "voz", label: "Voz", description: "Cómo se leen en voz alta las respuestas." },
  { id: "atajos", label: "Atajos", description: "Las teclas de cada acción. También en los tooltips y en los menús." },
  { id: "roles", label: "Roles", description: "Quién trabaja cuando una conversación orquesta, y con qué." },
  { id: "skills", label: "Skills", description: "Instrucciones que se adjuntan a un mensaje con $nombre." },
  {
    id: "proyectos",
    label: "Proyectos",
    description: "Las acciones de cada proyecto: comandos que lanzas con un clic.",
  },
  { id: "comandos", label: "Comandos y snippets", description: "Mensajes guardados con / y textos que se insertan con #." },
  { id: "proveedores", label: "Proveedores", description: "Cada CLI: si se puede usar, sus límites y dónde se ejecuta." },
  { id: "mcp", label: "Servidores MCP", description: "Herramientas extra que AgentForge pasa a tus agentes." },
  { id: "uso", label: "Uso", description: "Cuánto llevas gastado de cada CLI y cuándo se reinicia." },
  { id: "version", label: "Versión", description: "Qué versión de AgentForge tienes." },
];

function buildSubject(kind: Kind, value: string): Sujeto {
  switch (kind) {
    case "comando":
      return { tipo: "comando", patron: value };
    case "herramienta":
      return { tipo: "herramienta", patron: value };
    case "ruta_lectura":
      return { tipo: "ruta", ruta: value, acceso: "lectura" };
    case "ruta_escritura":
      return { tipo: "ruta", ruta: value, acceso: "lectura_escritura" };
  }
}

/** Un grupo de una sección: su título y sus filas en una tarjeta con separadores. */
export function Group({ title, children, testId }: { title?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="mt-8 first:mt-6" data-testid={testId}>
      {title && <h4 className="axes-ui mb-3 text-base font-semibold text-foreground">{title}</h4>}
      <div className="divide-y divide-border rounded-xl border border-card-border">{children}</div>
    </section>
  );
}

/** Las opciones de preset de un modo, con una muestra de su fondo y su acento. */
function presetOptions(mode: Mode) {
  const base = presetsFor(mode).map((preset) => ({
    value: preset.id,
    label: preset.label,
    icon: <Swatch preset={preset} />,
  }));
  const imported = importedPresets().filter((preset) => preset.mode === mode);
  const importedOptions = imported.map((preset, index) => ({
    value: preset.id,
    label: preset.label,
    icon: <Swatch preset={preset} />,
    heading: index === 0 ? "Importados" : undefined,
  }));
  return [...base, ...importedOptions];
}

function Swatch({ preset }: { preset: Preset }) {
  return (
    <span
      aria-hidden
      className="flex size-4 shrink-0 items-center justify-center rounded-full border border-glass-border"
      style={{ background: preset.background }}
    >
      <span className="size-1.5 rounded-full" style={{ background: preset.primary }} />
    </span>
  );
}

/** Una fila: rótulo y descripción a la izquierda, el control a la derecha. */
export function Row({ label, description, control, id }: { label: string; description?: ReactNode; control?: ReactNode; id?: string }) {
  return (
    <div className="flex min-h-14 items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={id} className="text-base text-foreground">
          {label}
        </p>
        {description && <div className="mt-0.5 text-compact text-muted-foreground">{description}</div>}
      </div>
      {control && <div className="flex shrink-0 items-center gap-2">{control}</div>}
    </div>
  );
}

/** El prompt de «Probar»: barato y con una respuesta reconocible. */
const AUX_TEST_PROMPT = "Responde solo con la palabra: listo";

type AuxTest = { status: "idle" } | { status: "testing" } | { status: "done"; text: string } | { status: "error"; message: string };

/** Ajustes → Proveedores: con qué CLI y modelo se hacen los turnos auxiliares, y probarlo. */
function AuxiliaryModel({
  auxiliar,
  assist = false,
  providers,
  disabled,
  run,
}: {
  auxiliar: ModeloAuxiliar | null;
  assist?: boolean;
  providers: ProviderInfo[];
  disabled: boolean;
  run: (command: Command) => void;
}) {
  const [test, setTest] = useState<AuxTest>({ status: "idle" });
  // Agy no puede hacer turnos auxiliares: el núcleo lo rechaza.
  const candidates = providers.filter((provider) => provider.id !== "agy");
  const provider = auxiliar ? providers.find((candidate) => candidate.id === auxiliar.agente) : undefined;
  const models = provider?.modelos ?? [];
  const chosenModel = auxiliar?.modelo ?? "";
  const modelOptions = [
    { value: "", label: "El predeterminado de la CLI" },
    ...models.map((model) => ({ value: model.id, label: model.nombre })),
  ];
  if (chosenModel && !models.some((model) => model.id === chosenModel)) {
    modelOptions.push({ value: chosenModel, label: chosenModel });
  }

  const choose = (agente: string, modelo: string | null) => {
    setTest({ status: "idle" });
    run({ type: "set_auxiliary_model", auxiliar: agente ? { agente, modelo } : null });
  };

  const probe = async () => {
    setTest({ status: "testing" });
    const result = await send({ type: "ask_auxiliary", prompt: AUX_TEST_PROMPT });
    if (result.type === "auxiliary_reply") setTest({ status: "done", text: result.texto });
    else if (result.type === "error") setTest({ status: "error", message: result.message });
    else setTest({ status: "error", message: "El núcleo respondió algo inesperado." });
  };

  return (
    <Group title="Modelo auxiliar" testId="aux-model">
      <p className="px-4 py-3 text-compact text-muted-foreground">
        Lo usa AgentForge para tareas pequeñas, como poner título a una conversación. Gasta de tu cuota. Sin elegir
        ninguno, esas funciones no aparecen.
      </p>
      <Row
        label="CLI"
        control={
          <Select
            label="CLI del modelo auxiliar"
            testId="aux-agent"
            disabled={disabled}
            value={auxiliar?.agente ?? ""}
            onChange={(agente) => choose(agente, null)}
            options={[
              { value: "", label: "Ninguno" },
              ...candidates.map((candidate) => ({ value: candidate.id, label: candidate.nombre })),
            ]}
          />
        }
      />
      <Row
        label="Modelo"
        control={
          <Select
            label="Modelo auxiliar"
            testId="aux-model-select"
            disabled={disabled || !auxiliar}
            value={chosenModel}
            onChange={(modelo) => auxiliar && choose(auxiliar.agente, modelo || null)}
            options={modelOptions}
          />
        }
      />
      <Row
        label="Probar"
        description={
          test.status === "done" ? (
            <span data-testid="aux-test-result">Respondió: {test.text}</span>
          ) : test.status === "error" ? (
            <span role="alert" data-testid="aux-test-result" className="text-error">
              {test.message}
            </span>
          ) : (
            "Le pide que responda una palabra."
          )
        }
        control={
          <Button
            variant="secondary"
            data-testid="aux-test"
            disabled={disabled || !auxiliar || test.status === "testing"}
            onClick={() => void probe()}
          >
            {test.status === "testing" ? "Probando…" : "Probar"}
          </Button>
        }
      />
      <Row
        id="assist-toggle-label"
        label="Resumen y sugerencia tras cada turno"
        description="Gasta un turno auxiliar por cada turno. Necesita un modelo auxiliar."
        control={
          <Switch
            data-testid="assist-toggle"
            aria-labelledby="assist-toggle-label"
            disabled={disabled || !auxiliar}
            checked={assist}
            onChange={(checked) => run({ type: "set_session_assist", activa: checked })}
          />
        }
      />
    </Group>
  );
}

/** Ajustes → Proveedores: con qué CLI y modelo se repite un turno si se llega al límite de uso. */
function FallbackModel({
  fallback,
  providers,
  disabled,
  run,
}: {
  fallback: ModeloReserva | null;
  providers: ProviderInfo[];
  disabled: boolean;
  run: (command: Command) => void;
}) {
  const provider = fallback ? providers.find((candidate) => candidate.id === fallback.agente) : undefined;
  const models = provider?.modelos ?? [];
  const chosenModel = fallback?.modelo ?? "";
  const modelOptions = [
    { value: "", label: "El predeterminado de la CLI" },
    ...models.map((model) => ({ value: model.id, label: model.nombre })),
  ];
  if (chosenModel && !models.some((model) => model.id === chosenModel)) {
    modelOptions.push({ value: chosenModel, label: chosenModel });
  }

  const choose = (agente: string, modelo: string | null) => {
    run({ type: "set_fallback_model", reserva: agente ? { agente, modelo } : null });
  };

  return (
    <Group title="Modelo de reserva" testId="fallback-model">
      <p className="px-4 py-3 text-compact text-muted-foreground">
        Si una CLI llega a su límite de uso a mitad de un turno, AgentForge lo repite una vez con este modelo. Al
        cambiar de CLI, la nueva recibe un resumen del historial, no la sesión entera. Sin elegir ninguno, el turno
        falla y te lo dice.
      </p>
      <Row
        label="CLI"
        control={
          <Select
            label="CLI del modelo de reserva"
            testId="fallback-agent"
            disabled={disabled}
            value={fallback?.agente ?? ""}
            onChange={(agente) => choose(agente, null)}
            options={[
              { value: "", label: "Ninguno" },
              ...providers.map((p) => ({ value: p.id, label: p.nombre })),
            ]}
          />
        }
      />
      <Row
        label="Modelo"
        control={
          <Select
            label="Modelo de reserva"
            testId="fallback-model-select"
            disabled={disabled || !fallback}
            value={chosenModel}
            onChange={(modelo) => fallback && choose(fallback.agente, modelo || null)}
            options={modelOptions}
          />
        }
      />
    </Group>
  );
}

function Grants({
  grants,
  disabled,
  run,
}: {
  grants: Concesion[];
  disabled: boolean;
  run: (command: Command) => void;
}) {
  const [efecto, setEfecto] = useState<Efecto>("deny");
  const [kind, setKind] = useState<Kind>("comando");
  const [value, setValue] = useState("");
  return (
    <Group title="Concesiones">
      <div className="px-4 py-3">
        <p className="text-compact text-muted-foreground">
          Se evalúan así: rechazar, preguntar, permitir y, si ninguna aplica, lo que diga el modo. Rechazar siempre
          gana, también en Acceso total, en las CLIs que preguntan o admiten reglas. Agy no las recibe, y Codex solo
          cuando pregunta.
        </p>
        <form
          className="mt-3 flex flex-wrap items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!value.trim()) return;
            run({ type: "add_grant", efecto, sujeto: buildSubject(kind, value.trim()), ambito: { tipo: "todas" } });
            setValue("");
          }}
        >
          <Select<Efecto>
            label="Efecto"
            testId="grant-effect"
            value={efecto}
            onChange={setEfecto}
            options={[
              { value: "deny", label: "Rechazar" },
              { value: "ask", label: "Preguntar" },
              { value: "allow", label: "Permitir" },
            ]}
          />
          <Select<Kind>
            label="Tipo"
            testId="grant-kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: "comando", label: "Comando" },
              { value: "herramienta", label: "Herramienta" },
              { value: "ruta_escritura", label: "Escribir en una ruta" },
              { value: "ruta_lectura", label: "Leer de una ruta" },
            ]}
          />
          <label className="sr-only" htmlFor="grant-value">
            Regla
          </label>
          <TextInput
            id="grant-value"
            className="ml-1 flex-1 font-mono"
            value={value}
            data-testid="grant-value"
            placeholder={kind === "comando" ? "cargo test *" : kind === "herramienta" ? "Write" : "D:\\Apps"}
            onChange={(event) => setValue(event.target.value)}
          />
          <Button type="submit" variant="primary" disabled={disabled || !value.trim()} data-testid="grant-add">
            Añadir
          </Button>
        </form>
      </div>
      {grants.length === 0 ? (
        <p className="px-4 py-3 text-base text-muted-foreground" data-testid="grants-empty">
          Todavía no hay ninguna.
        </p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-sm text-muted-foreground">
              <th className={`${cell} pl-4 text-sm font-normal`}>Efecto</th>
              <th className={`${cell} text-sm font-normal`}>Sobre</th>
              <th className={`${cell} text-sm font-normal`}>Alcance</th>
              <th className={cell}>
                <span className="sr-only">Quitar</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {grants.map((grant) => (
              <tr key={grant.id} data-testid="grant-row" className="last:[&>td]:border-b-0">
                <td className={`${cell} pl-4`}>
                  {grant.efecto === "deny" ? "Rechazar" : grant.efecto === "ask" ? "Preguntar" : "Permitir"}
                </td>
                <td className={`${cell} font-mono text-sm break-all`}>{grantSubject(grant)}</td>
                <td className={cell}>{grantScope(grant)}</td>
                <td className={`${cell} py-1.5 pr-3 text-right`}>
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    data-testid="grant-remove"
                    onClick={() => run({ type: "remove_grant", grant: grant.id })}
                  >
                    Quitar
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Group>
  );
}

function Coverage({ providers }: { providers: ProviderInfo[] }) {
  return (
    <section className="mt-8">
      <h4 className="axes-ui mb-1 text-base font-semibold text-foreground">Cobertura por proveedor</h4>
      <p className="mb-3 text-compact text-muted-foreground">
        Lo que cada CLI hace de verdad en cada modo. Sale de lo que se midió: nada se presenta como barrera si no
        lo es. En amarillo, lo que la CLI no hace cumplir.
      </p>
      <div className="overflow-x-auto rounded-xl border border-card-border">
        <table className="w-full border-collapse" data-testid="coverage">
          <thead>
            <tr className="bg-muted text-muted-foreground">
              <th className={`${cell} pl-4 text-sm font-normal`}>Modo</th>
              {providers.map((provider) => (
                <th key={provider.id} className={`${cell} text-sm font-normal`}>
                  {provider.nombre}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODES.map((row) => (
              <tr key={row.value}>
                <td className={`${cell} pl-4`}>{row.label}</td>
                {providers.map((provider) => {
                  const entry = provider.modos.find((mode) => mode.modo === row.value);
                  return (
                    <td key={provider.id} className={cell}>
                      {/* La etiqueta nativa es hermana de la celda de cobertura, nunca parte de su texto: la
                          cobertura sigue siendo el texto exacto del manifiesto. */}
                      <span
                        data-testid={`coverage-${provider.id}-${row.value}`}
                        aria-description={entry?.descripcion}
                        className={entry && !entry.barrera ? "text-warning" : "text-secondary-foreground"}
                      >
                        {entry?.cobertura ?? "No aplica"}
                      </span>
                      {entry && (
                        <span data-testid={`coverage-label-${provider.id}-${row.value}`} className="block text-muted-foreground">
                          {entry.etiqueta} ({row.label})
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <td className={`${cell} border-b-0 pl-4`}>Tarjetas</td>
              {providers.map((provider) => (
                <td key={provider.id} className={`${cell} border-b-0 text-secondary-foreground`}>
                  {provider.tarjetas ? "Sí" : "Ninguna, con aviso permanente"}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MiniChatSetting() {
  const [active, setActive] = useState(() => {
    try {
      return localStorage.getItem(MINI_SHORTCUT_KEY) !== null;
    } catch {
      return false;
    }
  });
  const [error, setError] = useState<string | null>(null);

  const handleToggle = async (checked: boolean) => {
    setError(null);
    if (checked) {
      try {
        await miniSetShortcut("Ctrl+Alt+Space");
        try {
          localStorage.setItem(MINI_SHORTCUT_KEY, "Ctrl+Alt+Space");
        } catch {
          /* sin almacenamiento */
        }
        setActive(true);
      } catch (err) {
        const message =
          typeof err === "string" ? err : (err as { message?: string })?.message ?? String(err);
        setError(message);
        try {
          localStorage.removeItem(MINI_SHORTCUT_KEY);
        } catch {
          /* sin almacenamiento */
        }
        setActive(false);
      }
    } else {
      try {
        await miniSetShortcut(null);
      } catch {
        /* ignorar fallo al quitar */
      }
      try {
        localStorage.removeItem(MINI_SHORTCUT_KEY);
      } catch {
        /* sin almacenamiento */
      }
      setActive(false);
    }
  };

  return (
    <Group title="Mini chat">
      <Row
        label="Mini chat"
        description="Abrir con Ctrl + Alt + Espacio desde cualquier aplicación"
        control={
          <div className="flex items-center gap-3">
            <Button variant="secondary" data-testid="mini-open" onClick={() => void miniToggle()}>
              Abrir ahora
            </Button>
            <div className="flex flex-col items-end">
              <Switch
                data-testid="mini-shortcut"
                aria-label="Abrir con Ctrl + Alt + Espacio desde cualquier aplicación"
                checked={active}
                onChange={handleToggle}
              />
              {error && (
                <span className="mt-1 text-xs text-destructive" data-testid="mini-shortcut-error">
                  {error}
                </span>
              )}
            </div>
          </div>
        }
      />
    </Group>
  );
}

function SpeechSection() {
  const prefs = useSpeechPrefs();
  const toast = useToast();
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const update = () => setVersion((v) => v + 1);
    window.speechSynthesis.addEventListener("voiceschanged", update);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", update);
  }, []);

  const voiceList = voices();
  const hasVoices = voiceList.length > 0;

  type RateValue = "0.75" | "1" | "1.25" | "1.5";
  const rateValue: RateValue = (["0.75", "1", "1.25", "1.5"].includes(String(prefs.rate))
    ? String(prefs.rate)
    : "1") as RateValue;

  return (
    <Group title="Lectura en voz alta">
      <Row
        label="Voz"
        description={
          hasVoices
            ? undefined
            : "Windows no tiene voces instaladas. Añádelas en Configuración → Hora e idioma → Voz."
        }
        control={
          <Select
            label="Voz"
            testId="settings-voice"
            disabled={!hasVoices}
            value={prefs.voice ?? ""}
            onChange={(value) => saveSpeech({ ...prefs, voice: value || null })}
            options={[
              { value: "", label: "Predeterminada" },
              ...voiceList.map((v) => ({
                value: v.voiceURI,
                label: `${v.name} (${v.lang})`,
              })),
            ]}
          />
        }
      />
      <Row
        label="Velocidad"
        control={
          <Segmented<RateValue>
            label="Velocidad"
            testId="settings-rate"
            value={rateValue}
            onChange={(value) => saveSpeech({ ...prefs, rate: Number(value) })}
            options={[
              { value: "0.75", label: "0,75×" },
              { value: "1", label: "1×" },
              { value: "1.25", label: "1,25×" },
              { value: "1.5", label: "1,5×" },
            ]}
          />
        }
      />
      <Row
        label="Probar"
        control={
          <Button
            variant="secondary"
            data-testid="settings-speak-sample"
            onClick={() => {
              const result = speak("muestra", "Así se leerán las respuestas de tus agentes.");
              if (result === "sin-voces") {
                toast({
                  title:
                    "Windows no tiene voces instaladas: añádelas en Configuración → Hora e idioma → Voz.",
                });
              }
            }}
          >
            Leer una muestra
          </Button>
        }
      />
    </Group>
  );
}

export function Settings({
  versions,
  grants,
  providers,
  argumentosProveedor = [],
  distros,
  auxiliar,
  assist = false,
  fallback = null,
  avisos,
  knowledgeTool,
  roles,
  orchestratorInstructions,
  savedTexts,
  servidoresMcp = [],
  espacios,
  currentProject = null,
  disabled,
  run,
  save,
  onClose,
  section: initial = "permisos",
}: {
  versions?: Versions;
  grants: Concesion[];
  providers: ProviderInfo[];
  /** Los argumentos extra locales de cada proveedor, para Ajustes → Proveedores y → Proyectos. */
  argumentosProveedor?: ArgumentosProveedor[];
  distros: string[];
  /** El modelo auxiliar elegido, para Ajustes → Proveedores. */
  auxiliar: ModeloAuxiliar | null;
  /** Si el resumen y la sugerencia tras el turno están activos. */
  assist?: boolean;
  /** El modelo de reserva elegido, para Ajustes → Proveedores. */
  fallback?: ModeloReserva | null;
  avisos: Avisos;
  /** Si los agentes reciben las herramientas de las notas, todos y planes del proyecto. */
  knowledgeTool: boolean;
  roles: Rol[];
  orchestratorInstructions: string;
  /** Los comandos y los snippets, para Ajustes → Comandos y snippets. */
  savedTexts: TextoGuardado[];
  /** Los servidores MCP del usuario, para Ajustes → Servidores MCP. */
  servidoresMcp?: ServidorMcp[];
  /** Los proyectos, para el ámbito de un comando. */
  espacios: Espacio[];
  /** El proyecto de la conversación abierta, para Ajustes → Proyectos. */
  currentProject?: string | null;
  disabled: boolean;
  run: (command: Command) => void;
  /** Como `run`, pero dice cómo fue: el editor de roles sigue abierto si falla. */
  save: (command: Command) => Promise<CommandResult>;
  onClose: () => void;
  /** La sección con la que abre. */
  section?: SettingsSection;
}) {
  const [section, setSection] = useState<SettingsSection>(initial);
  const steps = useSteps();
  const motion = useMotion();
  const theme = useTheme();
  const current = SECTIONS.find((candidate) => candidate.id === section) ?? SECTIONS[0];
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleDeleteTheme = (id: string) => {
    const remaining = importedPresets().filter((p) => p.id !== id);
    saveImportedPresets(remaining);
    saveTheme({
      ...theme.choice,
      dark: theme.choice.dark === id ? DEFAULT_PRESET : theme.choice.dark,
      light: theme.choice.light === id ? DEFAULT_PRESET : theme.choice.light,
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setImportError(null);
    try {
      const text = await file.text();
      const result = importVsCodeTheme(text, file.name);
      if (!result.ok) {
        setImportError(result.error);
        return;
      }
      const preset = result.preset;
      const currentImported = importedPresets();
      const nextImported = [...currentImported.filter((p) => p.id !== preset.id), preset];
      saveImportedPresets(nextImported);
      saveTheme({
        ...theme.choice,
        mode: preset.mode,
        [preset.mode]: preset.id,
      });
    } catch {
      setImportError("No es un archivo JSON de tema.");
    }
  };

  return (
    <Dialog
      title="Ajustes"
      testId="settings"
      bare
      width={1024}
      onClose={onClose}
      className="relative h-[min(653px,80vh)]"
    >
      <nav
        aria-label="Secciones de Ajustes"
        className="flex w-50 shrink-0 flex-col gap-0.5 overflow-y-auto bg-sidebar p-2 [scrollbar-width:none]"
      >
        <p className="px-2.5 pt-2 pb-1.5 text-sm text-muted-foreground">Ajustes</p>
        {SECTIONS.map((candidate) => (
          <button
            key={candidate.id}
            type="button"
            data-testid={`settings-nav-${candidate.id}`}
            aria-current={candidate.id === section ? "page" : undefined}
            onClick={() => setSection(candidate.id)}
            className="flex h-[30px] shrink-0 cursor-default items-center rounded-lg px-2.5 text-left text-base text-secondary-foreground hover:bg-secondary hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-foreground"
          >
            {candidate.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain" data-testid={`settings-${section}`}>
        <div className="mx-auto max-w-[624px] px-6 pt-10 pb-12">
          <h3 className="text-2xl font-semibold text-foreground">{current.label}</h3>
          <p className="mt-1 text-base text-secondary-foreground">{current.description}</p>

          {section === "permisos" && (
            <>
              <Grants grants={grants} disabled={disabled} run={run} />
              <Group title="Modos">
                {MODES.map((mode) => (
                  <Row key={mode.value} label={mode.label} description={mode.description} />
                ))}
              </Group>
              <Group title="Notas del proyecto">
                <Row
                  id="knowledge-tool-label"
                  label="Los agentes pueden leer y escribir las notas del proyecto"
                  description="Añade cuatro herramientas a cada turno. Apagado, las notas son solo tuyas."
                  control={
                    <Switch
                      data-testid="knowledge-tool"
                      aria-labelledby="knowledge-tool-label"
                      disabled={disabled}
                      checked={knowledgeTool}
                      onChange={(checked) => run({ type: "set_knowledge_tool", activa: checked })}
                    />
                  }
                />
              </Group>
              <Coverage providers={providers} />
            </>
          )}

          {section === "avisos" && (
            <Group title="Avisos">
              <Row
                id="notices-desktop-label"
                label="Avisos de escritorio"
                description="Una petición, un fallo o un turno terminado. Al pulsar un aviso, vas a esa conversación."
                control={
                  <Switch
                    data-testid="notices-desktop"
                    aria-labelledby="notices-desktop-label"
                    disabled={disabled}
                    checked={avisos.escritorio}
                    onChange={(checked) => run({ type: "set_notices", avisos: { ...avisos, escritorio: checked } })}
                  />
                }
              />
              <Row
                id="notice-done-label"
                label="Cuando un turno termina"
                control={
                  <Switch
                    data-testid="notice-done"
                    aria-labelledby="notice-done-label"
                    disabled={disabled || !avisos.escritorio}
                    checked={avisos.al_terminar}
                    onChange={(checked) => run({ type: "set_notices", avisos: { ...avisos, al_terminar: checked } })}
                  />
                }
              />
              <Row
                id="notice-failed-label"
                label="Cuando un turno falla"
                control={
                  <Switch
                    data-testid="notice-failed"
                    aria-labelledby="notice-failed-label"
                    disabled={disabled || !avisos.escritorio}
                    checked={avisos.al_fallar}
                    onChange={(checked) => run({ type: "set_notices", avisos: { ...avisos, al_fallar: checked } })}
                  />
                }
              />
              <Row
                id="notice-permission-label"
                label="Cuando hace falta tu permiso"
                control={
                  <Switch
                    data-testid="notice-permission"
                    aria-labelledby="notice-permission-label"
                    disabled={disabled || !avisos.escritorio}
                    checked={avisos.al_pedir_permiso}
                    onChange={(checked) => run({ type: "set_notices", avisos: { ...avisos, al_pedir_permiso: checked } })}
                  />
                }
              />
              <Row
                id="notices-sound-label"
                label="Con sonido"
                control={
                  <Switch
                    data-testid="notices-sound"
                    aria-labelledby="notices-sound-label"
                    disabled={disabled || !avisos.escritorio}
                    checked={avisos.sonido}
                    onChange={(checked) => run({ type: "set_notices", avisos: { ...avisos, sonido: checked } })}
                  />
                }
              />
            </Group>
          )}

          {section === "apariencia" && (
            <>
              <Group title="Conversación">
                <Row
                  label="Pasos de la conversación"
                  description="Al terminar un turno, lo que hizo el agente queda plegado bajo «Trabajó…» o a la vista."
                  control={
                    <Segmented<Steps>
                      label="Pasos de la conversación"
                      testId="settings-steps"
                      value={steps}
                      onChange={saveSteps}
                      options={[
                        { value: "folded", label: "Plegados" },
                        { value: "expanded", label: "A la vista" },
                      ]}
                    />
                  }
                />
              </Group>
              <Group title="Apariencia">
                <Row
                  label="Tema"
                  description="Sistema sigue a Windows."
                  control={
                    <Segmented<ThemeMode>
                      label="Tema"
                      testId="settings-theme"
                      value={theme.choice.mode}
                      onChange={(mode) => saveTheme({ ...theme.choice, mode })}
                      options={[
                        { value: "system", label: "Sistema" },
                        { value: "light", label: "Claro" },
                        { value: "dark", label: "Oscuro" },
                      ]}
                    />
                  }
                />
                {(["dark", "light"] as const).map((mode) => {
                  const isImported = importedPresets().some((p) => p.id === theme.choice[mode]);
                  return (
                    <Row
                      key={mode}
                      label={mode === "dark" ? "Colores del tema oscuro" : "Colores del tema claro"}
                      description={mode === theme.mode ? "Los que ves ahora." : undefined}
                      control={
                        <div className="flex items-center gap-2">
                          <Select
                            label={mode === "dark" ? "Colores del tema oscuro" : "Colores del tema claro"}
                            testId={`settings-preset-${mode}`}
                            value={theme.choice[mode]}
                            onChange={(id) => saveTheme({ ...theme.choice, [mode]: id })}
                            options={presetOptions(mode)}
                          />
                          {isImported && (
                            <IconButton
                              label="Borrar este tema"
                              data-testid="theme-delete"
                              onClick={() => handleDeleteTheme(theme.choice[mode])}
                            >
                              <IconTrash />
                            </IconButton>
                          )}
                        </div>
                      }
                    />
                  );
                })}
                <Row
                  label="Importar tema"
                  description="Se convierten el fondo, el texto, el acento y los colores del código. El resto se deriva, como en los demás presets."
                  control={
                    <div className="flex flex-col items-end gap-1">
                      <Button
                        variant="secondary"
                        data-testid="theme-import"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Importar un tema de VS Code…
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,.jsonc"
                        className="hidden"
                        onChange={handleImportFile}
                      />
                      {importError && (
                        <p className="text-compact text-destructive" data-testid="theme-import-error">
                          {importError}
                        </p>
                      )}
                    </div>
                  }
                />
                <Row
                  id="reduce-motion-label"
                  label="Reducir movimiento"
                  description={
                    motion.system
                      ? "Windows ya lo pide: no hay animaciones ni transiciones."
                      : "Quita las animaciones y las transiciones de menús, diálogos, avisos y paneles."
                  }
                  control={
                    <Switch
                      data-testid="settings-reduce-motion"
                      aria-labelledby="reduce-motion-label"
                      disabled={motion.system}
                      checked={motion.system || motion.choice === "reduce"}
                      onChange={(checked) => saveMotion(checked ? "reduce" : "system")}
                    />
                  }
                />
              </Group>
            </>
          )}

          {section === "voz" && <SpeechSection />}

          {section === "roles" && (
            <RolesSettings
              roles={roles}
              orchestratorInstructions={orchestratorInstructions}
              providers={providers}
              disabled={disabled}
              save={save}
            />
          )}

          {section === "skills" && (
            <SkillsSettings
              espacios={espacios}
              disabled={disabled}
              save={save}
            />
          )}

          {section === "proyectos" && (
            <ProjectSettings
              espacios={espacios}
              current={currentProject}
              providers={providers}
              argumentosProveedor={argumentosProveedor}
              disabled={disabled}
              save={save}
            />
          )}

          {section === "comandos" && <SavedTextsSettings textos={savedTexts} espacios={espacios} tipos={["comando", "snippet"]} />}

          {section === "proveedores" && (
            <>
              <AuxiliaryModel auxiliar={auxiliar} assist={assist} providers={providers} disabled={disabled} run={run} />
              <FallbackModel fallback={fallback} providers={providers} disabled={disabled} run={run} />
              <Group title="Proveedores y límites de uso" testId="providers">
                {providers.map((provider) => (
                  <div key={provider.id} data-testid="provider-detail" data-provider={provider.id} className="px-4 py-3">
                    <div className="flex items-start gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="text-base text-foreground">
                          {provider.nombre}{" "}
                          <span className="text-secondary-foreground">
                            {stateLabel(provider)} · {originLabel(provider.origen_modelos)}
                          </span>
                        </p>
                        <p className="mt-0.5 text-compact text-muted-foreground" data-testid="provider-limits">
                          {limitsLine(provider)}
                        </p>
                        <p className="mt-0.5 text-compact text-muted-foreground">
                          <span data-testid="provider-runs-in">
                            {provider.ejecuta_en ? `Ahora en ${provider.ejecuta_en}.` : "Aún sin localizar."}
                          </span>
                          {!provider.admite_wsl && " Solo en Windows."}
                        </p>
                      </div>
                      <Select
                        label={`Dónde se ejecuta ${provider.nombre}`}
                        testId={`provider-place-${provider.id}`}
                        disabled={disabled}
                        value={placeValue(provider.donde)}
                        onChange={(value) => run({ type: "set_provider_place", provider: provider.id, donde: placeOf(value) })}
                        options={placeOptions(provider, distros)}
                      />
                    </div>
                    {providerNotice(provider) && (
                      <p className="mt-1 text-compact text-secondary-foreground">{providerNotice(provider)}</p>
                    )}
                    {provider.aviso && <p className="mt-1 text-compact text-warning">{provider.aviso}</p>}
                    <ProviderNews
                      provider={provider}
                      testId={`provider-whats-new-${provider.id}`}
                      disabled={disabled}
                      className="mt-2"
                      onDismiss={(providerId) => run({ type: "dismiss_provider_news", provider: providerId })}
                    />
                    <ApiKeySetting provider={provider} disabled={disabled} save={save} />
                    <ProviderArgsSetting
                      proveedor={provider.id}
                      nombre={provider.nombre}
                      espacio={null}
                      valor={providerArgsFor(argumentosProveedor, provider.id, null)}
                      disabled={disabled}
                      save={save}
                      testIdPrefix={`provider-args-${provider.id}`}
                    />
                  </div>
                ))}
              </Group>
            </>
          )}

          {section === "mcp" && <McpSettings servidores={servidoresMcp} espacios={espacios} />}

          {section === "uso" && <UsageSettings providers={providers} onRefresh={() => run({ type: "refresh_providers" })} />}

          {section === "atajos" && (
            <>
              <MiniChatSetting />
              <ShortcutsSettings />
            </>
          )}

          {section === "version" && (
            <Group>
              <Row
                label="AgentForge"
                description={
                  <>
                    <span data-testid="versions">
                      {versions
                        ? `AgentForge V2 ${versions.app}, con el núcleo ${versions.core}.`
                        : "Sin conexión con el núcleo."}
                    </span>
                    {versions && versions.app !== versions.core && (
                      <span className="text-warning">
                        {" "}
                        La ventana y el núcleo son de versiones distintas: cierra AgentForge del todo y vuelve a abrirlo.
                      </span>
                    )}
                  </>
                }
              />
              <Row
                label="Actualizar"
                description="Instala la versión nueva encima: tus conversaciones y concesiones se conservan."
              />
            </Group>
          )}
        </div>
      </div>
      <IconButton data-testid="close-settings" label="Cerrar Ajustes" onClick={onClose} className="absolute top-4 right-4">
        <IconClose />
      </IconButton>
    </Dialog>
  );
}
