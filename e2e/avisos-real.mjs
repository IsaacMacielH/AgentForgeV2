// El aviso de Windows de verdad (H7-04), sin tokens: fake-agent pide permiso con la ventana cerrada. Se comprueba en
// el historial de avisos de Windows, se abre su enlace como lo abriría pulsarlo, y al final se borra lo registrado.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { target } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h7-datos");
const CAPTURAS = resolve(AQUI, "../docs/roadmap/h7-capturas");
mkdirSync(DATOS, { recursive: true });
mkdirSync(CAPTURAS, { recursive: true });
const APP_ID = "AgentForge.App";
const PROTOCOL = 55;

const dir = mkdtempSync(join(tmpdir(), "af-avisos-"));
const carpeta = join(dir, "proyecto");
mkdirSync(carpeta);
const pipe = `\\\\.\\pipe\\af-avisos-${process.pid}`;
const bin = (name) => join(target(), name);
const env = {
  ...process.env,
  AF_DATA_DIR: dir,
  AF_PIPE: pipe,
  AF_CORE_HOST: bin("af-core-host.exe"),
  AF_FAKE_AGENT: bin("fake-agent.exe"),
  AF_CLAUDE: bin("fake-agent.exe"),
  AF_MCP: bin("af-mcp.exe"),
  AF_NO_DISCOVERY: "1",
  AF_E2E_FOLDER: carpeta,
};
delete env.AF_NOTIFY_LOG;

const resultados = { fecha: new Date().toISOString() };
const espera = (ms) => new Promise((done) => setTimeout(done, ms));
const powershell = (script) =>
  execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env }).trim();

function coreCall(command) {
  const token = readFileSync(join(dir, "ipc-token"), "utf8").trim();
  return new Promise((done, fail) => {
    const socket = connect(pipe);
    socket.on("error", fail);
    const send = (id, body) => socket.write(`${JSON.stringify({ id, command: body })}\n`);
    createInterface({ input: socket }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.kind !== "response") return;
      if (message.id === 1) send(2, command);
      else {
        socket.destroy();
        done(message.result);
      }
    });
    send(1, { type: "hello", token, protocol_version: PROTOCOL });
  });
}

const HISTORIA = `[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];
$h = [Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('${APP_ID}');
$h | ForEach-Object { $_.Content.GetXml() }`;

const core = spawn(bin("af-core-host.exe"), [], { env, stdio: "ignore", detached: true });
core.unref();
let ventana;
try {
  for (let i = 0; i < 100; i++) {
    try {
      readFileSync(join(dir, "ipc-token"));
      break;
    } catch {
      await espera(100);
    }
  }
  await espera(500);
  const creada = await coreCall({ type: "create_conversation", folder: carpeta });
  const conversation = creada.info.conversacion.id;
  await coreCall({ type: "send_message", conversation, text: "edit uno.txt" });
  let pendientes = 0;
  for (let i = 0; i < 100 && pendientes === 0; i++) {
    await espera(100);
    pendientes = (await coreCall({ type: "get_snapshot" })).snapshot.approvals.length;
  }
  resultados.peticion = pendientes;
  await espera(3000);
  const historia = powershell(HISTORIA);
  resultados.avisos_en_historial = historia ? historia.split("<toast").length - 1 : 0;
  resultados.lleva_al_enlace = historia.includes(`agentforge://conversacion/${conversation}`);
  resultados.texto = historia.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  resultados.registro = powershell(
    "(Get-ItemProperty 'HKCU:\\Software\\Classes\\agentforge\\shell\\open\\command').'(default)'",
  ).replace(/^.*\\target\\/, "<target>\\");

  // Abrir el enlace como lo abre Windows al pulsar el aviso: por el protocolo registrado.
  const port = 9300 + Math.floor(Math.random() * 300);
  env.AF_CDP_PORT = String(port);
  powershell(`Start-Process 'agentforge://conversacion/${conversation}'`);
  const fin = Date.now() + 30_000;
  let browser;
  while (!browser) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      if (Date.now() > fin) throw error;
      await espera(250);
    }
  }
  ventana = browser;
  const page = browser.contexts()[0].pages()[0];
  await expect(page.getByTestId("approval-card")).toBeVisible({ timeout: 20_000 });
  resultados.tarjeta_al_abrir = true;
  await page.screenshot({ path: join(CAPTURAS, "enlace-del-aviso.png") });
} catch (error) {
  resultados.error = String(error).slice(0, 400);
} finally {
  await ventana?.close().catch(() => {});
  // La ventana que abrió el enlace no es de nadie más: se cierra.
  try {
    powershell(
      "Get-CimInstance Win32_Process -Filter \"Name='af-app.exe'\" | Where-Object { $_.CommandLine -match 'agentforge://' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
    );
  } catch {
    // Ya no estaba.
  }
  try {
    await coreCall({ type: "shutdown" });
  } catch {
    // Ya no está.
  }
  // Lo que registró el núcleo y los avisos de la prueba, fuera.
  for (const key of ["HKCU\\Software\\Classes\\agentforge", "HKCU\\Software\\Classes\\AppUserModelId\\AgentForge.App"]) {
    try {
      execFileSync("reg.exe", ["delete", key, "/f"], { stdio: "ignore" });
    } catch {
      // No estaba.
    }
  }
  try {
    powershell(`[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];
[Windows.UI.Notifications.ToastNotificationManager]::History.Clear('${APP_ID}')`);
  } catch {
    // Nada que borrar.
  }
  resultados.registro_borrado = powershell("Test-Path 'HKCU:\\Software\\Classes\\agentforge'") === "False";
  writeFileSync(join(DATOS, "avisos-real.json"), `${JSON.stringify(resultados, null, 2)}\n`);
  console.log(JSON.stringify(resultados, null, 2));
  try {
    execFileSync("taskkill", ["/F", "/T", "/PID", String(core.pid)], { stdio: "ignore" });
  } catch {
    // Ya terminó.
  }
  process.exit(0);
}
