#!/usr/bin/env node
// PP-11: medición sin tokens de "opencode serve" frente a "opencode acp".
//
// Qué hace (ficha fase-11): 5 repeticiones en frío de cada canal sobre una
// carpeta temporal de proyecto con 3 skills de prueba en .opencode/skills/,
// coste de RAM del árbol de procesos en reposo, y comprobación de
// "opencode serve --stdio". No envía prompts ni POST a message: cero tokens.
//
// Aislamiento: XDG_CONFIG_HOME / XDG_STATE_HOME / XDG_DATA_HOME dentro de la
// carpeta temporal (que se borra al terminar), OPENCODE_DISABLE_AUTOUPDATE=1
// y OPENCODE_DISABLE_MODELS_FETCH=1 (sin red ni autoactualización). No se pone
// OPENCODE_DISABLE_PROJECT_CONFIG (precisión 1): las skills de prueba son de
// proyecto y deben verse. Tampoco se pasa --standalone: el guion comprueba
// antes si "serve --help" lo acepta y solo lo usaría si lo aceptase.
//
// Uso: node scripts\\medir-opencode-serve.mjs [--repeticiones 5]
// El ejecutable se resuelve desde AF_OPENCODE o desde el PATH
// (opencode.exe; si solo hay opencode.cmd, su opencode.exe hermano de npm).

import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const SKILLS_PRUEBA = ["prueba-uno", "prueba-dos", "prueba-tres"];
const ESPERA_MS = 30000;
const hijos = new Set();

function argumentsArchivo() {
  const i = process.argv.indexOf("--repeticiones");
  const n = i >= 0 ? Number.parseInt(process.argv[i + 1], 10) : 5;
  return Number.isFinite(n) && n > 0 ? n : 5;
}

function resolverOpenCode() {
  if (process.env.AF_OPENCODE) return process.env.AF_OPENCODE;
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const exe = path.join(dir, "opencode.exe");
    if (fs.existsSync(exe)) return exe;
    const cmd = path.join(dir, "opencode.cmd");
    if (fs.existsSync(cmd)) {
      // El shim de npm apunta a un exe real junto a node_modules: ese se lanza directo.
      const hermano = path.join(dir, "node_modules", "@opencode", "cli", "bin", "opencode.exe");
      if (fs.existsSync(hermano)) return hermano;
      return cmd;
    }
    const ps1 = path.join(dir, "opencode.ps1");
    if (fs.existsSync(ps1)) return ps1;
  }
  return "opencode";
}

function lanzar(exe, args, opciones) {
  const esCmd = /\.(cmd|ps1)$/i.test(exe);
  const hijo = esCmd
    ? spawn("cmd.exe", ["/d", "/s", "/c", exe, ...args], opciones)
    : spawn(exe, args, opciones);
  hijos.add(hijo);
  hijo.on("exit", () => hijos.delete(hijo));
  return hijo;
}

function matarArbol(hijo) {
  if (!hijo || hijo.exitCode !== null) return Promise.resolve();
  const pid = hijo.pid;
  try {
    if (process.platform === "win32" && pid) {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 15000 });
    }
  } catch { /* cae al kill directo */ }
  try { hijo.kill("SIGKILL"); } catch { /* ya murió */ }
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 5000);
    hijo.once("exit", () => { clearTimeout(t); resolve(); });
  });
}

async function matarTodos() {
  for (const hijo of [...hijos]) await matarArbol(hijo);
}

// RAM del árbol en Windows: suma de WorkingSet64 (RSS) y de la memoria
// privada de cada proceso del árbol. El pid va embebido en el guion de
// PowerShell: con -Command, $args no liga el argumento y saldría 0.
function ramArbolMB(pid) {
  if (process.platform !== "win32" || !pid) return { rssMB: null, privadoMB: null };
  const ps =
    "$root=" + Number(pid) + ";" +
    "$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId;" +
    "$tree=@($root);" +
    "do { $n=$tree.Count; $tree += @($all | Where-Object { $tree -contains $_.ParentProcessId -and $tree -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId }) } while ($tree.Count -gt $n);" +
    "$procs=Get-Process -Id $tree -ErrorAction SilentlyContinue;" +
    "$ws=($procs | Measure-Object WorkingSet64 -Sum).Sum;" +
    "$pm=($procs | Measure-Object PrivateMemorySize64 -Sum).Sum;" +
    "Write-Output (([long]$ws).ToString() + '|' + ([long]$pm).ToString())";
  try {
    const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], {
      encoding: "utf8", timeout: 30000,
    });
    const [ws, pm] = (r.stdout || "").trim().split("|").map((x) => Number.parseInt(x, 10));
    const mb = (n) => (Number.isFinite(n) ? n / (1024 * 1024) : null);
    return { rssMB: mb(ws), privadoMB: mb(pm) };
  } catch {
    return { rssMB: null, privadoMB: null };
  }
}

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const puerto = s.address().port;
      s.close(() => resolve(puerto));
    });
  });
}

function entornoAislado(raizRep, extra = {}) {
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(raizRep, "config"),
    XDG_STATE_HOME: path.join(raizRep, "state"),
    XDG_DATA_HOME: path.join(raizRep, "data"),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    ...extra,
  };
  // Fuera lo que taparía la config del proyecto temporal o desviaría la del usuario.
  delete env.OPENCODE_CONFIG_CONTENT;
  delete env.OPENCODE_CONFIG_DIR;
  delete env.OPENCODE_DISABLE_PROJECT_CONFIG;
  delete env.OPENCODE_CONFIG_PROJECT_DISABLE;
  return env;
}

function ayuda(exe, args) {
  try {
    const esCmd = /\.(cmd|ps1)$/i.test(exe);
    const r = esCmd
      ? spawnSync("cmd.exe", ["/d", "/s", "/c", exe, ...args], { encoding: "utf8", timeout: 20000, windowsHide: true })
      : spawnSync(exe, args, { encoding: "utf8", timeout: 20000, windowsHide: true });
    return (r.stdout || "") + (r.stderr || "");
  } catch {
    return "";
  }
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const mediana = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.floor(v.length / 2)];
};
const redondeo = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);

async function withTimeoutPromesa(promesa, ms, etiqueta) {
  let temporizador;
  const limite = new Promise((_, reject) => {
    temporizador = setTimeout(() => reject(new Error(etiqueta + ": plazo vencido (" + ms + " ms)")), ms);
  });
  try {
    return await Promise.race([promesa, limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

// --- opencode acp: initialize + session/new + available_commands_update ---
async function medirAcp(exe, proyecto, raizRep, rep) {
  const t0 = performance.now();
  const hijo = lanzar(exe, ["acp"], {
    cwd: proyecto,
    env: entornoAislado(raizRep),
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let salio = "";
  hijo.stderr.on("data", (d) => { salio = (salio + d).slice(-2000); });
  const pendientes = new Map();
  let comandos = null;
  let avisoComandos = null;
  const linea = createInterface({ input: hijo.stdout });
  linea.on("line", (texto) => {
    let msg;
    try { msg = JSON.parse(texto); } catch { return; }
    if (msg && msg.id !== undefined && pendientes.has(msg.id)) {
      const { resolve } = pendientes.get(msg.id);
      pendientes.delete(msg.id);
      resolve(msg);
      return;
    }
    const update = msg?.params?.update;
    if (update?.sessionUpdate === "available_commands_update") {
      comandos = (update.availableCommands || []).map((c) => c.name).filter(Boolean);
      avisoComandos?.();
    }
  });
  const enviar = (id, method, params) => {
    const promesa = new Promise((resolve) => pendientes.set(id, { resolve }));
    hijo.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return withTimeoutPromesa(promesa, ESPERA_MS, method);
  };
  try {
    const init = await enviar(1, "initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "agentforge-pp11", version: "0" },
    });
    const msInitialize = performance.now() - t0;
    if (init.result?.protocolVersion !== 1) throw new Error("initialize sin protocolVersion 1: " + JSON.stringify(init).slice(0, 200));
    const sesion = await enviar(2, "session/new", { cwd: proyecto, mcpServers: [] });
    const msSesion = performance.now() - t0;
    if (sesion.error) throw new Error("session/new: " + JSON.stringify(sesion.error).slice(0, 300));
    if (!comandos) {
      await withTimeoutPromesa(new Promise((r) => { avisoComandos = r; }), 5000, "available_commands_update").catch(() => null);
    }
    const msTotal = performance.now() - t0;
    const opciones = sesion.result?.configOptions || [];
    const modos = (opciones.find((o) => o.id === "mode")?.options || []).map((o) => o.value || o.name);
    const modelos = (opciones.find((o) => o.id === "model")?.options || []).length;
    const ram = ramArbolMB(hijo.pid);
    return {
      rep, ok: true, msInitialize: redondeo(msInitialize), msHastaSesion: redondeo(msSesion),
      msTotal: redondeo(msTotal), comandos: comandos || [], modos, modelosConfig: modelos,
      steering: init.result?._meta?.steering?.supported ?? null, rssMB: redondeo(ram.rssMB), rssPrivadoMB: redondeo(ram.privadoMB),
      skillsPruebaEnAcp: SKILLS_PRUEBA.filter((s) => (comandos || []).includes(s)),
    };
  } catch (e) {
    return { rep, ok: false, error: String(e.message || e), stderr: salio.slice(-500) };
  } finally {
    try { hijo.stdin.end(); } catch { /* noop */ }
    linea.close();
    await matarArbol(hijo);
  }
}

// --- opencode serve: HTTP en 127.0.0.1 con OPENCODE_SERVER_PASSWORD ---
async function medirServe(exe, proyecto, raizRep, rep, usarStandalone) {
  const password = crypto.randomBytes(18).toString("hex");
  const cabeceras = { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") };
  let ultimoError = null;
  for (let intento = 0; intento < 2; intento++) {
    const puerto = await puertoLibre();
    const base = "http://127.0.0.1:" + puerto;
    const t0 = performance.now();
    const hijo = lanzar(exe, ["serve", ...(usarStandalone ? ["--standalone"] : []), "--hostname", "127.0.0.1", "--port", String(puerto)], {
      cwd: proyecto,
      env: entornoAislado(raizRep, { OPENCODE_SERVER_PASSWORD: password }),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let salio = "";
    hijo.stderr.on("data", (d) => { salio = (salio + d).slice(-2000); });
    hijo.stdout.on("data", (d) => { salio = (salio + d).slice(-2000); });
    try {
      const primeros200 = {};
      let agentes = null, comandos = null, skills = null, msCompleto = null;
      const plazo = performance.now() + ESPERA_MS;
      while (performance.now() < plazo) {
        if (hijo.exitCode !== null) throw new Error("serve salió con código " + hijo.exitCode + ": " + salio.slice(-300));
        for (const [clave, ruta] of [["agent", "/api/agent"], ["skill", "/api/skill"], ["command", "/api/command"]]) {
          try {
            const r = await fetch(base + ruta, { headers: cabeceras, signal: AbortSignal.timeout(2000) });
            if (r.status === 200 && !(clave in primeros200)) primeros200[clave] = redondeo(performance.now() - t0);
            if (r.status === 200) {
              const cuerpo = await r.json().catch(() => null);
              const datos = Array.isArray(cuerpo) ? cuerpo : cuerpo?.data;
              if (clave === "agent") agentes = datos;
              if (clave === "skill") skills = datos;
              if (clave === "command") comandos = datos;
            }
          } catch { /* aún no escucha */ }
        }
        const idsSkills = new Set((skills || []).map((s) => s.id || s.name));
        if ((agentes || []).length > 0 && (comandos || []).length > 0 && SKILLS_PRUEBA.every((s) => idsSkills.has(s))) {
          msCompleto = redondeo(performance.now() - t0);
          break;
        }
        await dormir(120);
      }
      if (msCompleto === null) throw new Error("catálogo de serve incompleto al agotar el plazo");
      // Sesión vacía (sin prompt): en 2.x vive en /api/session; se prueba también la raíz v1.
      let sesionCreada = false;
      for (const ruta of ["/api/session", "/session"]) {
        try {
          const r = await fetch(base + ruta, {
            method: "POST", headers: { ...cabeceras, "Content-Type": "application/json" },
            body: "{}", signal: AbortSignal.timeout(5000),
          });
          if (r.status >= 200 && r.status < 300) { sesionCreada = true; break; }
        } catch { /* siguiente ruta */ }
      }
      const ram = ramArbolMB(hijo.pid);
      let openapi = null, info = null;
      try {
        const r = await fetch(base + "/openapi.json", { headers: cabeceras, signal: AbortSignal.timeout(5000) });
        if (r.status === 200) {
          const spec = await r.json();
          const rutas = Object.keys(spec.paths || {});
          openapi = {
            totalRutas: rutas.length,
            rutasClave: rutas.filter((p) => /command|agent|skill|session[^/]*$|shell|revert|share|compact|prompt/.test(p)),
          };
        }
      } catch { /* sin OpenAPI */ }
      try {
        const r = await fetch(base + "/api/info", { headers: cabeceras, signal: AbortSignal.timeout(5000) });
        if (r.status === 200) info = await r.json().then((j) => j?.data ?? j).catch(() => null);
      } catch { /* noop */ }
      return {
        rep, ok: true, msPrimer200: primeros200, msCompleto,
        agentes: (agentes || []).map((a) => a.id || a.name),
        comandos: (comandos || []).map((c) => c.id || c.name),
        skillsPrueba: Object.fromEntries(SKILLS_PRUEBA.map((s) => [s, (skills || []).some((x) => (x.id || x.name) === s)])),
        skillsTotal: (skills || []).length,
        sesionCreada, rssMB: redondeo(ram.rssMB), rssPrivadoMB: redondeo(ram.privadoMB), openapi, versionInfo: info?.version ?? null,
      };
    } catch (e) {
      ultimoError = e;
      if (intento === 0 && /salió/.test(String(e.message || ""))) continue;
      return { rep, ok: false, error: String(e.message || e), stderr: salio.slice(-500) };
    } finally {
      await matarArbol(hijo);
    }
  }
  return { rep, ok: false, error: String(ultimoError?.message || ultimoError) };
}

// --- opencode serve --stdio: ¿habla por stdio o anuncia una URL? ---
async function medirStdio(exe, proyecto, raizRep, usarStandalone) {
  const password = crypto.randomBytes(18).toString("hex");
  const puerto = await puertoLibre();
  const hijo = lanzar(exe, ["serve", "--stdio", ...(usarStandalone ? ["--standalone"] : []), "--hostname", "127.0.0.1", "--port", String(puerto)], {
    cwd: proyecto,
    env: entornoAislado(raizRep, { OPENCODE_SERVER_PASSWORD: password }),
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const trozos = [];
  hijo.stdout.on("data", (d) => trozos.push(d.toString()));
  hijo.stderr.on("data", (d) => trozos.push("stderr: " + d.toString()));
  try {
    const plazo = Date.now() + 15000;
    while (!trozos.join("").includes("{") && Date.now() < plazo && hijo.exitCode === null) await dormir(100);
    const primeraLinea = trozos.join("").split(/\r?\n/).find((l) => l.trim().startsWith("{")) || "";
    let urlAnunciada = null;
    try { urlAnunciada = JSON.parse(primeraLinea)?.url || null; } catch { /* no es JSON */ }
    // ¿Responde algo por stdio si se le escribe HTTP o JSON-RPC?
    const antes = trozos.length;
    hijo.stdin.write("GET /api/info HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    await dormir(1200);
    hijo.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
    await dormir(1200);
    const respuestaPorStdio = trozos.slice(antes).join("").trim();
    let httpEnUrlAnunciada = null;
    if (urlAnunciada) {
      try {
        const r = await fetch(urlAnunciada.replace(/\/$/, "") + "/api/info", {
          headers: { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
          signal: AbortSignal.timeout(3000),
        });
        httpEnUrlAnunciada = r.status;
      } catch (e) { httpEnUrlAnunciada = "error: " + e.message; }
    }
    return {
      primeraLineaStdout: primeraLinea.trim(), urlAnunciada, puertoUsado: urlAnunciada ? Number(new URL(urlAnunciada).port) : null,
      puertoPedido: puerto, respuestaPorStdio: respuestaPorStdio || null, httpEnUrlAnunciada,
      procesoVivo: hijo.exitCode === null,
    };
  } finally {
    await matarArbol(hijo);
  }
}

async function main() {
  const repeticiones = argumentsArchivo();
  const exe = resolverOpenCode();
  const version = (ayuda(exe, ["--version"]).trim().split(/\r?\n/)[0] || "").trim();
  const ayudaServe = ayuda(exe, ["serve", "--help"]);
  const serveExiste = /Start the .*API|serve/.test(ayudaServe) && !/Unrecognized|unknown command/i.test(ayudaServe);
  const standaloneAyuda = ayuda(exe, ["serve", "--standalone", "--help"]);
  const standaloneAceptado = !/Unrecognized flag/i.test(standaloneAyuda);
  console.log("PP-11 medición opencode serve frente a opencode acp (sin tokens)");
  console.log("ejecutable: " + exe);
  console.log("versión: " + (version || "(sin salida)"));
  console.log("serve existe: " + serveExiste + "; serve acepta --standalone: " + standaloneAceptado);

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "pp11-opencode-"));
  const resultado = { version, serveExiste, standaloneAceptado, exe, acp: [], serve: [], stdio: null };
  try {
    const proyecto = path.join(raiz, "proyecto");
    for (const nombre of SKILLS_PRUEBA) {
      const dir = path.join(proyecto, ".opencode", "skills", nombre);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "SKILL.md"),
        "---\nname: " + nombre + "\ndescription: Skill de prueba " + nombre + " (PP-11)\n---\nInstrucciones de la skill de prueba " + nombre + ".\n");
    }
    for (let i = 1; i <= repeticiones; i++) {
      fs.mkdirSync(path.join(raiz, "acp-" + i), { recursive: true });
      const r = await medirAcp(exe, proyecto, path.join(raiz, "acp-" + i), i);
      resultado.acp.push(r);
      console.log("acp rep " + i + ": " + (r.ok
        ? "total=" + r.msTotal + " ms (initialize=" + r.msInitialize + " ms), RSS=" + r.rssMB + " MB (privado=" + r.rssPrivadoMB + " MB), comandos=[" + r.comandos.join(",") + "], modos=[" + r.modos.join(",") + "], modelos=" + r.modelosConfig + ", skillsPrueba=" + JSON.stringify(r.skillsPruebaEnAcp)
        : "ERROR " + r.error));
      await dormir(250);
    }
    if (serveExiste) {
      for (let i = 1; i <= repeticiones; i++) {
        fs.mkdirSync(path.join(raiz, "serve-" + i), { recursive: true });
        const r = await medirServe(exe, proyecto, path.join(raiz, "serve-" + i), i, standaloneAceptado);
        resultado.serve.push(r);
        console.log("serve rep " + i + ": " + (r.ok
          ? "primer200=" + JSON.stringify(r.msPrimer200) + " ms, completo=" + r.msCompleto + " ms, RSS=" + r.rssMB + " MB (privado=" + r.rssPrivadoMB + " MB), sesión=" + r.sesionCreada + ", skillsPrueba=" + JSON.stringify(r.skillsPrueba) + " (total skills=" + r.skillsTotal + "), agentes=[" + r.agentes.join(",") + "], comandos=[" + r.comandos.join(",") + "]"
          : "ERROR " + r.error));
        await dormir(250);
      }
      fs.mkdirSync(path.join(raiz, "stdio"), { recursive: true });
      resultado.stdio = await medirStdio(exe, proyecto, path.join(raiz, "stdio"), standaloneAceptado);
      console.log("serve --stdio: " + JSON.stringify(resultado.stdio));
    }
    const resumen = (xs, campo) => ({ mediana: redondeo(mediana(xs.filter((x) => x.ok).map((x) => x[campo]))), maximo: redondeo(Math.max(...xs.filter((x) => x.ok).map((x) => x[campo] ?? -Infinity), -Infinity)) });
    resultado.resumen = {
      acpMsTotal: resumen(resultado.acp, "msTotal"),
      acpRssMB: resumen(resultado.acp, "rssMB"),
      acpRssPrivadoMB: resumen(resultado.acp, "rssPrivadoMB"),
      serveMsCompleto: resultado.serve.length ? resumen(resultado.serve, "msCompleto") : null,
      serveRssMB: resultado.serve.length ? resumen(resultado.serve, "rssMB") : null,
      serveRssPrivadoMB: resultado.serve.length ? resumen(resultado.serve, "rssPrivadoMB") : null,
    };
    if (!Number.isFinite(resultado.resumen.acpMsTotal.maximo)) resultado.resumen.acpMsTotal.maximo = null;
    console.log("resumen: " + JSON.stringify(resultado.resumen));
    console.log("JSON " + JSON.stringify(resultado));
  } finally {
    await matarTodos();
    for (let i = 0; i < 6; i++) {
      try { fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); break; }
      catch { await dormir(500); }
    }
    if (fs.existsSync(raiz)) console.log("AVISO: no se pudo borrar " + raiz);
  }
}

main().then(() => process.exit(0)).catch(async (e) => {
  console.error("PP-11 error: " + (e?.stack || e));
  await matarTodos();
  process.exit(1);
});
