// Solo con H0_TEST. El bucle de frames solo corre mientras se graba, para no falsear el reposo.
import { frameStats, percentile } from "./stats";

const frames = new Float64Array(400_000);
let nFrames = 0;
let grabando = false;
let excluir: [number, number][] = [];
let tareasLargas: { start: number; ms: number }[] = [];
let latencias: number[] = [];
let latenciasTerminal: number[] = [];
let pendienteTecla: number | null = null;

function bucle(t: number) {
  if (!grabando) return;
  if (nFrames < frames.length) frames[nFrames++] = t;
  requestAnimationFrame(bucle);
}

function instalarLatencia() {
  document.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.dataset?.testid === "composer-input") pendienteTecla = e.timeStamp;
  }, true);
  document.addEventListener("input", () => {
    const t = pendienteTecla;
    if (t === null) return;
    pendienteTecla = null;
    // Tras el render de React: el siguiente frame, y una tarea después de pintarlo.
    requestAnimationFrame(() => {
      const c = new MessageChannel();
      c.port1.onmessage = () => latencias.push(performance.now() - t);
      c.port2.postMessage(0);
    });
  }, true);
}

function instalarTareasLargas() {
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) tareasLargas.push({ start: e.startTime, ms: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {
    // No disponible: el informe lo verá vacío.
  }
}

const api = {
  framesStart() {
    nFrames = 0;
    excluir = [];
    tareasLargas = [];
    grabando = true;
    requestAnimationFrame(bucle);
  },
  framesStop() {
    grabando = false;
  },
  marcarExcluir(ini: number, fin: number) {
    excluir.push([ini, fin]);
  },
  ahora: () => performance.now(),
  framesResumen(ini?: number, fin?: number) {
    let marcas = Array.from(frames.subarray(0, nFrames));
    const soloVentana = ini !== undefined && fin !== undefined;
    if (soloVentana) marcas = marcas.filter((t) => t >= ini && t <= fin);
    const stats = frameStats(marcas, soloVentana ? [] : excluir);
    const largas = tareasLargas.filter((t) => t.ms > 50 && (!soloVentana || (t.start >= ini && t.start <= fin)));
    return { ...stats, tareas_largas: largas.length, tarea_larga_max_ms: largas.reduce((m, t) => Math.max(m, t.ms), 0), visibilidad: document.visibilityState };
  },
  latenciaInicio() {
    latencias = [];
    latenciasTerminal = [];
  },
  latenciaResumen() {
    const r = (v: number[]) => ({ n: v.length, p50_ms: percentile(v, 50), p95_ms: percentile(v, 95), max_ms: v.length ? Math.max(...v) : NaN });
    return { composer: r(latencias), terminal: r(latenciasTerminal) };
  },
  instalarLatenciaTerminal() {
    const t = window.__h0Terminal?.term;
    if (!t) return false;
    let pendiente: number | null = null;
    t.onData(() => { pendiente = performance.now(); });
    t.onRender(() => {
      if (pendiente !== null) {
        latenciasTerminal.push(performance.now() - pendiente);
        pendiente = null;
      }
    });
    return true;
  },
};

export type Instrumentos = typeof api;

declare global {
  interface Window {
    __h0?: Instrumentos;
  }
}

export function instalarInstrumentos() {
  window.__h0 = api;
  instalarLatencia();
  instalarTareasLargas();
}
