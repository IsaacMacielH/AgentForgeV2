// Lo común a las pruebas del instalador (H10-03 y H10-04).
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

export const TARGET = process.env.CARGO_TARGET_DIR ?? "D:\\Documentos\\Proyectos\\AgentForgeV2\\target";
export const PROTOCOL = 59;
export const NOMBRE = "AgentForge V2";
export const ACCESO = join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", `${NOMBRE}.lnk`);
export const espera = (ms) => new Promise((done) => setTimeout(done, ms));

/** Los instaladores generados, del más nuevo al más viejo. */
export function instaladores() {
  const carpeta = join(TARGET, "release", "bundle", "nsis");
  const nuevos = readdirSync(carpeta)
    .filter((nombre) => nombre.endsWith(".exe"))
    .map((nombre) => join(carpeta, nombre))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!nuevos.length) throw new Error("no hay instalador: ejecuta e2e\\empaquetar.ps1");
  return nuevos;
}

/** El instalador que se pide en la línea de órdenes, o el más nuevo. */
export function instalador() {
  return process.argv[2] ? resolve(process.argv[2]) : instaladores()[0];
}

/** Arranca la app instalada en `programa` y conecta con su núcleo por el pipe. */
export async function arrancar(programa, env) {
  const ventana = spawn(join(programa, "af-app.exe"), [], { env, stdio: "ignore" });
  const ficha = join(env.AF_DATA_DIR, "ipc-token");
  const token = await hasta(
    () => existsSync(ficha) && readFileSync(ficha, "utf8").trim(),
    60_000,
    "el token del núcleo",
  );
  return { ventana, nucleo: await cliente(env.AF_PIPE, token) };
}

/** Desinstala en silencio y espera a que el programa desaparezca. */
export async function desinstalar(programa, env) {
  execFileSync(join(programa, "uninstall.exe"), ["/S"], { env, stdio: "ignore" });
  // El desinstalador se copia a %TEMP% y sale enseguida: se espera al resultado.
  await hasta(() => !existsSync(join(programa, "af-app.exe")), 120_000, "que se borre el programa");
}

export const powershell = (script) =>
  execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();

/** Los procesos cuyo ejecutable está dentro de `carpeta`. */
export function procesosEn(carpeta) {
  const ruta = carpeta.replaceAll("'", "''");
  const salida = powershell(
    `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${ruta}', 'OrdinalIgnoreCase') } | ForEach-Object { "$($_.Name) $($_.ProcessId)" }`,
  );
  return salida ? salida.split(/\r?\n/) : [];
}

/** La entrada de «Aplicaciones instaladas», si la hay. */
export function entrada() {
  return powershell(
    `Get-ChildItem HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -eq '${NOMBRE}' } | ForEach-Object { "$($_.DisplayName)|$($_.DisplayVersion)|$($_.InstallLocation)" }`,
  );
}

export async function hasta(condicion, ms, que) {
  const fin = Date.now() + ms;
  for (;;) {
    const valor = await condicion();
    if (valor) return valor;
    if (Date.now() > fin) throw new Error(`plazo agotado: ${que}`);
    await espera(250);
  }
}

/** Un cliente del pipe del núcleo, como la ventana. */
export async function cliente(pipe, token) {
  const socket = await hasta(
    () =>
      new Promise((done) => {
        const intento = connect(pipe);
        intento.once("connect", () => done(intento));
        intento.once("error", () => done(null));
      }),
    30_000,
    "conectar con el núcleo",
  );
  const pendientes = new Map();
  createInterface({ input: socket }).on("line", (line) => {
    const mensaje = JSON.parse(line);
    if (mensaje.kind === "response") pendientes.get(mensaje.id)?.(mensaje.result);
  });
  let siguiente = 1;
  const call = (command) =>
    new Promise((done) => {
      const id = siguiente++;
      pendientes.set(id, done);
      socket.write(`${JSON.stringify({ id, command })}\n`);
    });
  const hola = await call({ type: "hello", token, protocol_version: PROTOCOL });
  if (hola.type !== "welcome") throw new Error(`hello: ${JSON.stringify(hola)}`);
  return { call, cerrar: () => socket.destroy(), pid: hola.core_pid };
}

