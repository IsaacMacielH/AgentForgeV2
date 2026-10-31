/** Percentil p (0-100) con interpolación lineal. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const i = ((s.length - 1) * p) / 100;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** Frames por segundo en cada segundo completo entre la primera y la última marca. */
export function fpsPerSecond(stamps: readonly number[]): number[] {
  if (stamps.length < 2) return [];
  const t0 = stamps[0];
  const seconds = Math.floor((stamps[stamps.length - 1] - t0) / 1000);
  const out = new Array<number>(seconds).fill(0);
  for (const t of stamps) {
    const i = Math.floor((t - t0) / 1000);
    if (i < seconds) out[i] += 1;
  }
  return out;
}

export type FrameStats = { segundos: number; fps_medio: number; fps_p1_por_segundo: number; frame_ms_p95: number; frames: number };

/** Estadísticas de una serie de marcas, sin los intervalos excluidos [ini, fin]. */
export function frameStats(stamps: readonly number[], excluir: readonly [number, number][] = []): FrameStats {
  const cruza = (x: number, y: number) => excluir.some(([a, b]) => y >= a && x <= b);
  const deltas: number[] = [];
  let tiempo = 0;
  // Cada tramo entre exclusiones se cuenta aparte: un hueco no es un segundo con 0 frames.
  const tramos: number[][] = [[]];
  stamps.forEach((t, i) => {
    if (i > 0 && !cruza(stamps[i - 1], t)) {
      deltas.push(t - stamps[i - 1]);
      tiempo += t - stamps[i - 1];
      tramos[tramos.length - 1].push(t);
    } else {
      tramos.push(cruza(t, t) ? [] : [t]);
    }
  });
  return {
    segundos: tiempo / 1000,
    frames: deltas.length,
    fps_medio: tiempo > 0 ? (deltas.length * 1000) / tiempo : NaN,
    fps_p1_por_segundo: percentile(tramos.flatMap(fpsPerSecond), 1),
    frame_ms_p95: percentile(deltas, 95),
  };
}
