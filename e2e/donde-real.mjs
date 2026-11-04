// H10-10 con las CLIs de tu equipo: dónde se encuentra Claude según lo elegido. Sin tokens: solo se
// localiza y se comprueba la CLI, no se abre ningún turno. Núcleo de pruebas y datos temporales.
//
// Antes: `powershell -File e2e\compilar.ps1`.
//
// node donde-real.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGET, cliente, espera, hasta } from "./instalacion.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h10-datos");
const raiz = mkdtempSync(join(tmpdir(), "af-donde-"));
const env = { ...process.env };
for (const nombre of Object.keys(env)) {
  if (nombre.startsWith("AF_") || nombre.startsWith("FAKE_AGENT")) delete env[nombre];
}
Object.assign(env, {
  AF_DATA_DIR: raiz,
  AF_PIPE: `\\\\.\\pipe\\af-donde-${process.pid}`,
  AF_NOTIFY_LOG: join(raiz, "avisos.log"),
});

const nucleo = spawn(join(TARGET, "debug", "af-core-host.exe"), [], { env, stdio: "ignore" });
const resultado = { fecha: new Date().toISOString() };
try {
  const ficha = join(raiz, "ipc-token");
  const token = await hasta(() => existsSync(ficha) && readFileSync(ficha, "utf8").trim(), 30_000, "el token");
  const { call, cerrar } = await cliente(env.AF_PIPE, token);
  const claude = async () =>
    (await call({ type: "get_snapshot" })).snapshot.providers.find((p) => p.id === "claude");
  /** Espera a que Claude quede localizado (o no) tras elegir dónde. */
  const tras = async (donde) => {
    if (donde) await call({ type: "set_provider_place", provider: "claude", donde });
    await espera(500);
    const info = await hasta(
      async () => {
        const actual = await claude();
        return (actual.ejecuta_en || actual.estado === "sin_instalar") && actual;
      },
      240_000,
      "que se compruebe Claude",
    );
    return { donde: info.donde, ejecuta_en: info.ejecuta_en, estado: info.estado, detalle: info.detalle };
  };
  resultado.automatico = await tras(null);
  resultado.distros = (await call({ type: "get_snapshot" })).snapshot.distros_wsl;
  resultado.windows = await tras({ tipo: "windows" });
  if (resultado.distros.length) {
    resultado.wsl = await tras({ tipo: "wsl", distro: resultado.distros[0] });
  }
  await call({ type: "set_provider_place", provider: "claude", donde: { tipo: "automatico" } });
  await call({ type: "shutdown" });
  cerrar();
} catch (error) {
  resultado.error = String(error?.stack ?? error).slice(0, 1200);
} finally {
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(join(DATOS, "donde-real.json"), `${JSON.stringify(resultado, null, 2)}\n`);
  console.log(JSON.stringify(resultado, null, 2));
  await espera(1500);
  nucleo.kill();
  rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
