import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { invoke, launch, sleep } from "../helpers";

const DATOS = process.env.H0_DATOS ?? resolve(import.meta.dirname, "../../../docs/roadmap/h0-datos");
const REPETICIONES = Number(process.env.H0_REPETICIONES ?? 3);
const MENSAJES = process.env.H0_MENSAJES; // Para la prueba rápida de la ficha.
const URL = process.env.H0_URL ?? "https://github.com/tauri-apps/tauri";
const ENVIAR = resolve(import.meta.dirname, "../../medir/enviar-teclas.ps1");

type W = Window & { __h0: Record<string, (...a: number[]) => unknown> };
const call = <T>(page: Page, fn: string, ...args: number[]) =>
  page.evaluate(([f, a]) => (window as unknown as W).__h0[f as string](...(a as number[])), [fn, args] as const) as Promise<T>;

function teclas(n: number) {
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ENVIAR, "-Teclas", String(n)], { stdio: "pipe" });
}

function eventos(dir: string): string[] {
  try {
    return readFileSync(join(dir, "eventos.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l).evento);
  } catch {
    return [];
  }
}

async function limpiarComposer(page: Page) {
  await page.fill('[data-testid="composer-input"]', "");
}

async function medirTeclas(page: Page, testid: string, n: number) {
  await invoke(page, "test_focus_ui");
  await page.click(`[data-testid="${testid}"]`);
  await sleep(300);
  await call(page, "latenciaInicio");
  teclas(n);
  await sleep(500);
  return call<Record<string, { n: number; p50_ms: number; p95_ms: number; max_ms: number }>>(page, "latenciaResumen");
}

for (let rep = 1; rep <= REPETICIONES; rep++) {
  test(`fps y latencia, repetición ${rep}`, async () => {
    test.setTimeout(20 * 60_000);
    const dir = mkdtempSync(join(tmpdir(), "af-h0-fps-"));
    const app = await launch({ H0_ESCENARIO: "A", H0_URL: URL, H0_RUN_DIR: dir, ...(MENSAJES ? { H0_MENSAJES: MENSAJES } : {}) });
    const { page } = app;
    try {
      await page.waitForFunction(() => Boolean((window as unknown as W).__h0));
      await expect.poll(() => eventos(dir), { timeout: 90_000 }).toContain("stream_inicio");
      await page.bringToFront();
      expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
      await page.waitForFunction(() => (window as unknown as { __h0Terminal?: unknown }).__h0Terminal);
      await call(page, "instalarLatenciaTerminal");

      const corto = Boolean(MENSAJES);
      await sleep(corto ? 3_000 : 60_000);

      // Scroll durante el streaming, informado aparte. Después vuelve a seguir el final.
      const scrollIni = await call<number>(page, "ahora");
      await page.hover('[data-testid="transcript"]');
      const finScroll = Date.now() + (corto ? 3_000 : 10_000);
      for (let dir2 = -1; Date.now() < finScroll; dir2 = -dir2) {
        for (let i = 0; i < 10; i++) {
          await page.mouse.wheel(0, dir2 * 120);
          await sleep(30);
        }
      }
      const scrollFin = await call<number>(page, "ahora");
      await call(page, "marcarExcluir", scrollIni, scrollFin);
      const boton = page.getByTestId("to-bottom");
      if (await boton.count()) await boton.click();
      await sleep(1_000);

      // Latencia al escribir durante el streaming.
      const latIni = await call<number>(page, "ahora");
      const durante = await medirTeclas(page, "composer-input", corto ? 30 : 200);
      await call(page, "marcarExcluir", latIni, await call<number>(page, "ahora"));
      await limpiarComposer(page);

      await expect.poll(() => eventos(dir), { timeout: 15 * 60_000, intervals: [2_000] }).toContain("stream_fin");
      await call(page, "framesStop");
      const stream = await call<Record<string, number | string>>(page, "framesResumen");
      const scroll = await call<Record<string, number | string>>(page, "framesResumen", scrollIni, scrollFin);

      // Latencia en reposo, en el compositor y en la terminal.
      await sleep(corto ? 1_000 : 10_000);
      const reposo = await medirTeclas(page, "composer-input", corto ? 30 : 200);
      await limpiarComposer(page);
      const terminal = await medirTeclas(page, "terminal", corto ? 30 : 100);

      const renderer = await page.evaluate(() => (window as unknown as { __h0Terminal: { renderer: () => string } }).__h0Terminal.renderer());
      const resultado = {
        repeticion: rep,
        fecha: new Date().toISOString(),
        url: URL,
        mensajes: MENSAJES ? Number(MENSAJES) : 300,
        renderizador_terminal: renderer,
        invalida: eventos(dir).includes("invalida"),
        stream,
        scroll_durante_stream: scroll,
        latencia_composer_durante_stream: durante.composer,
        latencia_composer_reposo: reposo.composer,
        latencia_terminal: terminal.terminal,
      };
      mkdirSync(DATOS, { recursive: true });
      writeFileSync(join(DATOS, `fps-latencia-${rep}.json`), JSON.stringify(resultado, null, 2) + "\n");
      console.log(JSON.stringify(resultado));
    } finally {
      await app.close();
    }
  });
}
