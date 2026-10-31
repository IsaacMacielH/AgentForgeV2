import { describe, expect, it } from "vitest";
import { fpsPerSecond, frameStats, percentile } from "./stats";

describe("percentile", () => {
  it("interpola entre valores", () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([0, 10], 95)).toBeCloseTo(9.5);
    expect(percentile([5, 1, 3], 0)).toBe(1);
    expect(percentile([5, 1, 3], 100)).toBe(5);
  });
  it("sin datos da NaN", () => {
    expect(percentile([], 50)).toBeNaN();
  });
});

describe("frameStats", () => {
  const a60 = Array.from({ length: 601 }, (_, i) => (i * 1000) / 60);

  it("una serie estable a 60 Hz da 60 fps", () => {
    const s = frameStats(a60);
    expect(s.fps_medio).toBeCloseTo(60);
    expect(s.frame_ms_p95).toBeCloseTo(1000 / 60);
    expect(s.segundos).toBeCloseTo(10);
  });

  it("los intervalos excluidos no cuentan", () => {
    const conPausa = [...a60, 10_000 + 500, 10_000 + 1000];
    expect(frameStats(conPausa).fps_medio).toBeLessThan(60);
    expect(frameStats(conPausa, [[10_000, 12_000]]).fps_medio).toBeCloseTo(60);
  });
});

describe("frameStats con exclusión", () => {
  it("un hueco excluido no cuenta como un segundo con 0 frames", () => {
    const a = Array.from({ length: 121 }, (_, i) => (i * 1000) / 60);
    const b = a.map((t) => t + 5000);
    expect(frameStats([...a, ...b], [[2100, 4900]]).fps_p1_por_segundo).toBeGreaterThan(55);
  });
});

describe("fpsPerSecond", () => {
  it("cuenta los frames de cada segundo completo", () => {
    expect(fpsPerSecond([0, 100, 200, 1100, 2000, 2100])).toEqual([3, 1]);
  });
});
