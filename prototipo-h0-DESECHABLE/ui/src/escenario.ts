import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { send } from "./core";
import { transcript } from "./transcript/store";

export type Config = { escenario: string | null; url: string | null; test: boolean; t0: number | null };

export async function loadConfig(): Promise<Config> {
  try {
    return await invoke<Config>("h0_config");
  } catch {
    return { escenario: null, url: null, test: false, t0: null };
  }
}

export const event = (name: string, datos?: unknown) => invoke("h0_event", { name, datos: datos ?? null }).catch(() => {});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const SIM = { seed: 421, count: 300, chars_por_delta: 64, hz: 30 } as const;

/** Escenario Q21, sin intervención y sin CDP. A lleva panel de navegador; B no. */
export async function runScenario(cfg: Config, open: { conversation: () => void; terminal: () => void; browser: () => void }) {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") void event("invalida", { motivo: "ventana oculta" });
  });

  open.conversation();
  open.terminal();
  for (let i = 0; i < 100 && !window.__h0Terminal?.text().includes(">"); i++) await sleep(200);
  void send({ t: "pty_input", data: "Get-ChildItem C:\\Windows\\System32 | Select-Object -First 500\r" });
  await sleep(4000);
  void event("terminal_lista", { renderer: window.__h0Terminal?.renderer() });

  if (cfg.escenario === "A") {
    const cargado = new Promise<boolean>((resolve) => {
      void listen("panel-loaded", () => resolve(true));
      setTimeout(() => resolve(false), 45_000);
    });
    open.browser();
    const ok = await cargado;
    void event(ok ? "panel_cargado" : "panel_sin_confirmar");
    await sleep(3000);
  }

  transcript.onDone = () => void event("stream_fin");
  transcript.reset();
  void event("stream_inicio");
  void send({ t: "sim_start", ...SIM });
}
