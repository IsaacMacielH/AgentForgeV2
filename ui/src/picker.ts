// Lo que muestra el selector de agente y modelo, sin React.
import type { DondeEjecutar } from "./generated/DondeEjecutar";
import type { LimiteUso } from "./generated/LimiteUso";
import type { ModeloInfo } from "./generated/ModeloInfo";
import type { ModeloReserva } from "./generated/ModeloReserva";
import type { OrigenModelos } from "./generated/OrigenModelos";
import type { Preset } from "./generated/Preset";
import type { ProviderInfo } from "./generated/ProviderInfo";

export type PickerRow =
  | { kind: "section"; label: string }
  | { kind: "preset"; preset: Preset; provider: ProviderInfo }
  | { kind: "provider"; provider: ProviderInfo }
  | { kind: "model"; provider: ProviderInfo; model: ModeloInfo | null; favorite: boolean };

export const DEFAULT_MODEL = "Predeterminado";

function matches(query: string, ...texts: (string | null | undefined)[]): boolean {
  const haystack = texts.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

export function modelName(provider: ProviderInfo | undefined, model: string | null): string {
  if (!model) return DEFAULT_MODEL;
  return provider?.modelos.find((known) => known.id === model)?.nombre ?? model;
}

/** El valor del grupo de esfuerzo cuando no se elige ninguno: decide la CLI. */
export const AUTO_EFFORT = "auto";

const EFFORT_LABELS: Record<string, string> = {
  none: "Ninguno",
  minimal: "Mínimo",
  low: "Bajo",
  medium: "Medio",
  high: "Alto",
  xhigh: "Muy alto",
  max: "Máximo",
  ultra: "Ultra",
};

/** Un nivel en español. Uno que no se conoce sale como lo dice la CLI. */
export function effortLabel(level: string): string {
  return EFFORT_LABELS[level] ?? level;
}

/** Los niveles de un modelo; sin modelo, los del predeterminado de la CLI. */
export function effortLevels(provider: ProviderInfo | undefined, model: string | null): string[] {
  if (!provider) return [];
  if (model === null) return provider.esfuerzos_predeterminado;
  return provider.modelos.find((known) => known.id === model)?.esfuerzos ?? [];
}

/** Qué hace «Auto»: el nivel que usa la CLI, si lo dice. */
export function autoEffortHint(provider: ProviderInfo | undefined, model: string | null): string {
  const level = provider?.modelos.find((known) => known.id === model)?.esfuerzo_predeterminado;
  const who = provider?.nombre ?? "la CLI";
  return level ? `Auto usa el nivel de ${who}: ${effortLabel(level)}.` : `Auto usa el nivel de ${who}.`;
}

/** Al cambiar de modelo, el nivel elegido sigue si el nuevo lo tiene; si no, vuelve a Auto. */
export function keptEffort(provider: ProviderInfo | undefined, model: string | null, effort: string | null): string | null {
  return effort !== null && effortLevels(provider, model).includes(effort) ? effort : null;
}

/** Las filas del selector: presets, y cada proveedor con sus modelos, los favoritos primero. */
export function pickerRows(
  providers: ProviderInfo[],
  presets: Preset[],
  favorites: string[],
  query: string,
): PickerRow[] {
  const rows: PickerRow[] = [];
  const presetRows: PickerRow[] = [];
  for (const preset of presets) {
    const provider = providers.find((known) => known.id === preset.proveedor);
    if (!provider) continue;
    const model = modelName(provider, preset.modelo);
    if (matches(query, preset.nombre, provider.nombre, model)) {
      presetRows.push({ kind: "preset", preset, provider });
    }
  }
  if (presetRows.length > 0) rows.push({ kind: "section", label: "Presets" }, ...presetRows);

  const providerRows: PickerRow[] = [];
  for (const provider of providers) {
    const isFavorite = (model: ModeloInfo) => favorites.includes(`${provider.id}/${model.id}`);
    const headerMatches = matches(query, provider.id, provider.nombre);
    // Lo que no está instalado no tiene modelos que elegir.
    const candidates: PickerRow[] =
      provider.estado === "sin_instalar"
        ? []
        : [
            { kind: "model", provider, model: null, favorite: false },
            ...[...provider.modelos]
              .sort((a, b) => Number(isFavorite(b)) - Number(isFavorite(a)))
              .map(
                (model): PickerRow => ({
                  kind: "model",
                  provider,
                  model,
                  favorite: isFavorite(model),
                }),
              ),
          ];
    const models = headerMatches
      ? candidates
      : candidates.filter(
          (row) =>
            row.kind === "model" &&
            matches(query, provider.id, provider.nombre, row.model?.nombre ?? DEFAULT_MODEL, row.model?.id),
        );
    if (headerMatches || models.length > 0) {
      providerRows.push({ kind: "provider", provider }, ...models);
    }
  }
  if (providerRows.length > 0) rows.push({ kind: "section", label: "Proveedores" }, ...providerRows);
  return rows;
}

/** El estado en pocas palabras. Lo que no pregunta nunca se presenta como «Disponible». */
/** Una opción de dónde se ejecuta una CLI (H10-10). */
export type PlaceOption = { value: string; label: string };

/** El valor de un `<select>`: «automatico», «windows» o «wsl:<distro>». */
export function placeValue(donde: DondeEjecutar): string {
  return donde.tipo === "wsl" ? `wsl:${donde.distro}` : donde.tipo;
}

export function placeOf(value: string): DondeEjecutar {
  if (value.startsWith("wsl:")) return { tipo: "wsl", distro: value.slice(4) };
  return value === "windows" ? { tipo: "windows" } : { tipo: "automatico" };
}

/** Automático, Windows y, si la CLI puede, una opción por distro. La elegida sale aunque ya no esté. */
export function placeOptions(provider: ProviderInfo, distros: string[]): PlaceOption[] {
  const options: PlaceOption[] = [
    { value: "automatico", label: "Automático" },
    { value: "windows", label: "Windows (PowerShell)" },
  ];
  if (!provider.admite_wsl) return options;
  const all = [...distros];
  if (provider.donde.tipo === "wsl" && !all.includes(provider.donde.distro)) all.push(provider.donde.distro);
  return [...options, ...all.map((distro) => ({ value: `wsl:${distro}`, label: `WSL · ${distro}` }))];
}

export function stateLabel(provider: ProviderInfo): string {
  switch (provider.estado) {
    case "sin_instalar":
      return "Sin instalar";
    case "sin_sesion":
      return "Sin sesión";
    case "disponible":
      return provider.tarjetas ? "Disponible" : "Sin preguntas";
    case "sin_comprobar":
      return provider.tarjetas ? "Sin comprobar" : "Sin preguntas";
  }
}

export function originLabel(origin: OrigenModelos): string {
  switch (origin) {
    case "cli":
      return "Modelos leídos de la CLI";
    case "ultima":
      return "Modelos de la última lectura";
    case "manifiesto":
      return "Modelos conocidos, sin leer de la CLI";
  }
}

/** Lo que hay que hacer para poder usarla, si hace falta algo. */
export function providerNotice(provider: ProviderInfo | undefined): string | null {
  if (!provider) return null;
  if (provider.estado === "sin_instalar") {
    return provider.detalle ?? `${provider.nombre} no está instalado.`;
  }
  if (provider.estado === "sin_sesion") {
    if (provider.login) {
      return `${provider.nombre} no tiene sesión. Inicia sesión en una terminal con: ${provider.login}`;
    }
    // Sin comando de sesión, como Openference: el núcleo dice qué falta (su clave).
    return provider.detalle;
  }
  return null;
}

function limitText(limit: LimiteUso, now: Date): string {
  const used = limit.alcanzado
    ? "alcanzado"
    : limit.usado_pct === null
      ? "sin dato"
      : `${limit.usado_pct} %`;
  if (limit.reinicia_ms === null) return `${limit.etiqueta}: ${used}`;
  const reset = new Date(limit.reinicia_ms);
  const sameDay = reset.toDateString() === now.toDateString();
  const when = reset.toLocaleString("es", {
    ...(sameDay ? {} : { day: "numeric", month: "short" }),
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${limit.etiqueta}: ${used}, reinicia ${when}`;
}

/** Una ventana que ya se reinició no dice nada del presente. */
function stillValid(limit: LimiteUso, now: Date): boolean {
  return limit.reinicia_ms === null || limit.reinicia_ms > now.getTime();
}

/** Los límites en una línea. Quien no informa lo dice: no es un cero. */
export function limitsLine(provider: ProviderInfo | undefined, now = new Date()): string | null {
  if (!provider) return null;
  if (!provider.informa_limites) return `${provider.nombre} no informa de sus límites de uso.`;
  const vigentes = provider.limites.filter((limit) => stillValid(limit, now));
  if (vigentes.length === 0) return `${provider.nombre}: aún no hay datos de uso.`;
  return `${provider.nombre}. ${vigentes.map((limit) => limitText(limit, now)).join(" · ")}`;
}

/** Si esta fila del selector coincide con el modelo de reserva guardado. */
export function isFallback(reserva: ModeloReserva | null, agente: string, modelo: string | null): boolean {
  if (!reserva) return false;
  return reserva.agente === agente && reserva.modelo === modelo;
}
