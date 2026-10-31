import { chromium, type Browser, type Page } from "@playwright/test";
import { execSync, spawn, type ChildProcess } from "node:child_process";

export const EXE = process.env.H0_EXE ?? "D:/Documentos/Proyectos/AgentForgeV2/target/release/h0-app.exe";
export const CDP = "http://127.0.0.1:9222";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type App = { page: Page; browser: Browser; child: ChildProcess; close: () => Promise<void> };

export function countProcesses(): number {
  const out = execSync(
    `powershell -NoProfile -Command "@(Get-Process h0-app,h0-core -ErrorAction SilentlyContinue).Count + @(Get-CimInstance Win32_Process -Filter \\"Name='msedgewebview2.exe'\\" | Where-Object { $_.CommandLine -match 'webview-exe-name=h0-app.exe' }).Count"`,
  );
  return Number(out.toString().trim());
}

async function waitNoProcesses(ms = 15_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (countProcesses() === 0) return;
    await sleep(300);
  }
  throw new Error("quedan procesos de h0-app");
}

/** Lanza el binario de release con CDP y H0_TEST, y devuelve la página de la interfaz. */
export async function launch(env: Record<string, string> = {}): Promise<App> {
  await waitNoProcesses();
  const child = spawn(EXE, [], { env: { ...process.env, H0_CDP: "1", H0_TEST: "1", ...env }, stdio: "ignore" });

  const t0 = Date.now();
  for (;;) {
    try {
      if ((await fetch(`${CDP}/json/version`)).ok) break;
    } catch {
      // Todavía no escucha.
    }
    if (Date.now() - t0 > 20_000) throw new Error("el puerto de CDP no abrió en 20 s");
    await sleep(200);
  }

  const browser = await chromium.connectOverCDP(CDP);
  let page: Page | undefined;
  for (let i = 0; i < 50 && !page; i++) {
    page = browser.contexts()[0]?.pages().find((p) => p.url().includes("tauri.localhost"));
    if (!page) await sleep(200);
  }
  if (!page) throw new Error("no aparece la página de la interfaz");

  const close = async () => {
    await browser.close().catch(() => {});
    try {
      execSync(`taskkill /T /F /PID ${child.pid}`, { stdio: "ignore" });
    } catch {
      // Ya había terminado.
    }
    await waitNoProcesses();
  };
  return { page, browser, child, close };
}

export function invoke<T = unknown>(page: Page, cmd: string, args?: Record<string, unknown>): Promise<T> {
  return page.evaluate(
    ([c, a]) => (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<never> } }).__TAURI_INTERNALS__.invoke(c as string, a),
    [cmd, args] as const,
  ) as Promise<T>;
}
