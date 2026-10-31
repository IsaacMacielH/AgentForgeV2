import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { invoke, launch, sleep } from "./helpers";

const DATOS = process.env.H0_DATOS ?? resolve(import.meta.dirname, "../../docs/roadmap/h0-datos");

type Box = { x: number; y: number; w: number; h: number };

function slot(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const r = document.querySelector('[data-testid="panel-slot"]')!.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
}

async function expectAligned(page: Page) {
  await sleep(600);
  const [s, b] = [await slot(page), await invoke<Box>(page, "test_panel_bounds")];
  for (const k of ["x", "y", "w", "h"] as const) expect(Math.abs(s[k] - b[k]), `${k}: hueco ${s[k]}, panel ${b[k]}`).toBeLessThanOrEqual(1);
}

async function terminalText(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __h0Terminal: { text: () => string } }).__h0Terminal.text());
}

async function runInTerminal(page: Page, line: string) {
  await page.click('[data-testid="terminal"]');
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

test("terminal y navegador en la misma ventana, también al redimensionar", async () => {
  const app = await launch();
  try {
    const { page } = app;
    await page.click('[data-testid="open-conversation"]');
    await page.click('[data-testid="open-terminal"]');
    await page.click('[data-testid="open-browser"]');
    await page.waitForFunction(() => (window as unknown as { __h0Terminal?: { text: () => string } }).__h0Terminal?.text().includes(">"), null, { timeout: 15_000 });
    await expect(page.getByTestId("panel-url")).toHaveValue(/github/, { timeout: 20_000 });

    for (const [w, h] of [[1280, 800], [1000, 700], [1400, 800]]) {
      await invoke(page, "test_set_window_size", { w, h });
      await expectAligned(page);

      const cols = await page.evaluate(() => (window as unknown as { __h0Terminal: { cols: () => number } }).__h0Terminal.cols());
      const marker = `ancho-${w}`;
      await runInTerminal(page, `"${marker}=" + $Host.UI.RawUI.WindowSize.Width`);
      await expect.poll(async () => (await terminalText(page)).match(new RegExp(`^${marker}=(\\d+)`, "m"))?.[1], { timeout: 8_000 }).toBe(String(cols));
    }

    // La terminal sigue respondiendo después de todo lo anterior.
    await runInTerminal(page, 'echo "sigue-viva-ñ"');
    await expect.poll(() => terminalText(page), { timeout: 8_000 }).toMatch(/^sigue-viva-ñ/m);
    const renderer = await page.evaluate(() => (window as unknown as { __h0Terminal: { renderer: () => string } }).__h0Terminal.renderer());
    expect(renderer).toBe("webgl");
  } finally {
    await app.close();
  }
});

test("CallDevToolsProtocolMethod desde Tauri, y el panel sin acceso al IPC", async () => {
  const app = await launch();
  try {
    const { page } = app;
    await page.click('[data-testid="open-conversation"]');
    await page.click('[data-testid="open-browser"]');
    await expect(page.getByTestId("panel-url")).toHaveValue(/github/, { timeout: 20_000 });
    await sleep(4_000);

    const evalPanel = (expression: string) => invoke<string>(page, "test_cdp_eval", { expression });
    const titulo = JSON.parse(await evalPanel("document.title"));
    const internals = JSON.parse(await evalPanel("typeof window.__TAURI_INTERNALS__"));
    // Si la página pudiera invocar comandos, core_send devolvería éxito.
    const invocacion = JSON.parse(
      await evalPanel(
        "(async () => { if (!window.__TAURI_INTERNALS__) return 'sin IPC'; try { await window.__TAURI_INTERNALS__.invoke('core_send', { json: '{\"t\":\"ping\"}' }); return 'PERMITIDO'; } catch (e) { return 'rechazado: ' + e; } })()",
      ),
    );
    const resultado = {
      accesible: true,
      metodo: "ICoreWebView2::CallDevToolsProtocolMethod con Runtime.evaluate",
      puerto_abierto_para_el_panel: false,
      titulo_leido: titulo.result?.value,
      typeof_tauri_internals_en_panel: internals.result?.value,
      invocar_core_send_desde_panel: invocacion.result?.value,
    };
    mkdirSync(DATOS, { recursive: true });
    writeFileSync(resolve(DATOS, "cdp-probe.json"), JSON.stringify(resultado, null, 2) + "\n");
    expect(resultado.titulo_leido).toMatch(/tauri/i);
    expect(resultado.invocar_core_send_desde_panel).not.toBe("PERMITIDO");
  } finally {
    await app.close();
  }
});
