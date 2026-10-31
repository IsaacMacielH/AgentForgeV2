import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { invoke, launch, sleep } from "./helpers";

// Solo con H0_CAPTURAS=1: abre ventanas y toma capturas de la pantalla real.
const SALIDA = resolve(import.meta.dirname, "../../docs/roadmap/h0-capturas");
const CAPTURAR = resolve(import.meta.dirname, "../medir/capturar.ps1");

async function capturar(page: Page, nombre: string) {
  await invoke(page, "test_focus_ui");
  await page.mouse.move(640, 300);
  await sleep(700);
  const pos = await invoke<{ x: number; y: number }>(page, "plugin:window|inner_position", { label: "main" });
  const size = await invoke<{ width: number; height: number }>(page, "plugin:window|inner_size", { label: "main" });
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CAPTURAR, "-X", String(pos.x), "-Y", String(pos.y), "-Ancho", String(size.width), "-Alto", String(size.height), "-Salida", join(SALIDA, `${nombre}.png`)]);
}

test("capturas para la aprobación visual", async () => {
  test.skip(!process.env.H0_CAPTURAS, "solo con H0_CAPTURAS=1");
  mkdirSync(SALIDA, { recursive: true });
  const app = await launch();
  const { page } = app;
  try {
    await invoke(page, "test_set_window_size", { w: 1280, h: 800 });
    await page.waitForSelector('[data-testid="screen-home"]');
    await capturar(page, "inicio");

    await page.click('[data-testid="agent-button"]');
    await capturar(page, "menu-agente");
    await page.keyboard.press("Escape");

    await page.click('[data-testid="mode-button"]');
    await capturar(page, "menu-modos");
    await page.keyboard.press("Escape");

    await page.click('[data-testid="open-conversation"]');
    await expect(page.getByTestId("permission-card")).toBeVisible();
    await capturar(page, "conversacion");

    await page.click('[data-testid="open-terminal"]');
    await page.click('[data-testid="open-browser"]');
    await expect(page.getByTestId("panel-url")).toHaveValue(/github/, { timeout: 20_000 });
    await page.waitForFunction(() => (window as unknown as { __h0Terminal?: { text: () => string } }).__h0Terminal?.text().includes(">"), null, { timeout: 15_000 });
    await sleep(5_000);
    await capturar(page, "lienzo");

    await page.click('[data-testid="composer-input"]');
    await page.fill('[data-testid="composer-input"]', "/sim 30");
    await page.press('[data-testid="composer-input"]', "Enter");
    await sleep(15_000);
    await capturar(page, "lienzo-streaming");

    await page.click('[aria-label="Navegador abierto"]');
    await page.click('[aria-label="Terminal abierta"]');
    await sleep(1_000);
    await capturar(page, "transcript");

    await page.click('[data-testid="win-max"]');
    await sleep(1_000);
    await capturar(page, "maximizada");
    await page.click('[data-testid="win-max"]');
  } finally {
    await app.close();
  }
});
