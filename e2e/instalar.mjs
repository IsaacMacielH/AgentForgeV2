// Instala, usa y desinstala AgentForge V2 de verdad (H10-03). Sin tokens: el agente es fake-agent.
//
// Instala en silencio en una carpeta temporal, arranca la app instalada con datos temporales, abre una
// conversación por el pipe del núcleo instalado y deja el núcleo en marcha con la ventana cerrada. Después
// desinstala, también en silencio, y comprueba que no queda ni el núcleo, ni el programa, ni el acceso
// directo, ni su entrada de «Aplicaciones instaladas», y que los datos siguen ahí.
//
// Toca el perfil del usuario mientras dura: el acceso directo del menú Inicio y la entrada en HKCU. Los
// quita al desinstalar. Antes: `powershell -File e2e\empaquetar.ps1`.
//
// node instalar.mjs [instalador.exe]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCESO, NOMBRE, TARGET, cliente, entrada, espera, hasta, instalador, powershell, procesosEn } from "./instalacion.js";

const raiz = mkdtempSync(join(tmpdir(), "af-instalar-"));
const programa = join(raiz, "programa");
const datos = join(raiz, "datos");
const proyecto = join(raiz, "proyecto");
mkdirSync(datos);
mkdirSync(proyecto);
const env = {
  ...process.env,
  AF_DATA_DIR: datos,
  AF_PIPE: `\\\\.\\pipe\\af-instalar-${process.pid}`,
  AF_FAKE_AGENT: join(TARGET, "debug", "fake-agent.exe"),
  AF_NO_DISCOVERY: "1",
  // Sin avisos en el escritorio ni registros en Windows.
  AF_NOTIFY_LOG: join(datos, "avisos.log"),
};
const resultado = { instalador: instalador() };
let ventana;
try {
  if (existsSync(ACCESO) || entrada()) throw new Error(`${NOMBRE} ya está instalado: desinstálalo antes`);

  // 1. Instalar en silencio. `/D` va al final y sin comillas.
  execFileSync(resultado.instalador, ["/S", `/D=${programa}`], { env, stdio: "ignore" });
  resultado.archivos = readdirSync(programa).sort();
  for (const archivo of ["af-app.exe", "af-core-host.exe", "af-mcp.exe", "af-agent.exe", "uninstall.exe"]) {
    if (!resultado.archivos.includes(archivo)) throw new Error(`falta ${archivo} en la instalación`);
  }
  resultado.acceso_directo = existsSync(ACCESO);
  resultado.entrada = entrada();
  if (!resultado.acceso_directo || !resultado.entrada) throw new Error("falta el acceso directo o la entrada");

  // 2. Arrancar la app instalada: lanza el núcleo instalado.
  ventana = spawn(join(programa, "af-app.exe"), [], { env, stdio: "ignore", detached: false });
  const token = await hasta(
    () => existsSync(join(datos, "ipc-token")) && readFileSync(join(datos, "ipc-token"), "utf8").trim(),
    60_000,
    "el token del núcleo",
  );
  const nucleo = await cliente(env.AF_PIPE, token);
  resultado.procesos_instalados = procesosEn(programa);
  if (!resultado.procesos_instalados.some((linea) => linea.startsWith("af-core-host.exe"))) {
    throw new Error("el núcleo no es el instalado");
  }

  // 3. Una conversación con fake-agent.
  const creada = await nucleo.call({ type: "create_conversation", folder: proyecto });
  if (creada.type !== "conversation") throw new Error(`create_conversation: ${JSON.stringify(creada)}`);
  const conversation = creada.info.conversacion.id;
  await nucleo.call({ type: "send_message", conversation, text: "hola desde la app instalada" });
  const mensajes = await hasta(
    async () => {
      const pagina = await nucleo.call({ type: "get_messages", conversation, before: null, limit: 10 });
      return pagina.messages?.some((mensaje) => JSON.stringify(mensaje.autor).includes("proveedor")) && pagina.messages;
    },
    60_000,
    "la respuesta del agente",
  );
  resultado.mensajes = mensajes.length;
  nucleo.cerrar();

  // 4. Cerrar la ventana: el núcleo sigue (sobrevive a la ventana).
  ventana.kill();
  await espera(1500);
  resultado.nucleo_tras_cerrar_la_ventana = procesosEn(programa);

  // 5. Desinstalar en silencio. El desinstalador se copia a %TEMP% y sale enseguida: se espera al resultado.
  execFileSync(join(programa, "uninstall.exe"), ["/S"], { env, stdio: "ignore" });
  await hasta(() => !existsSync(join(programa, "af-app.exe")), 120_000, "que se borre el programa");
  await hasta(() => procesosEn(programa).length === 0, 30_000, "que no quede ningún proceso");
  await hasta(() => !existsSync(ACCESO) && !entrada(), 30_000, "que se quiten el acceso y la entrada");
  resultado.tras_desinstalar = {
    programa: existsSync(programa) ? readdirSync(programa) : "borrado",
    procesos: procesosEn(programa),
    nucleo_vivo: powershell(`[bool](Get-Process -Id ${nucleo.pid} -ErrorAction SilentlyContinue)`),
    datos_conservados: existsSync(join(datos, "agentforge.db")),
  };
  if (resultado.tras_desinstalar.nucleo_vivo !== "False") throw new Error("el núcleo sigue vivo");
  if (!resultado.tras_desinstalar.datos_conservados) throw new Error("desinstalar borró los datos");
  resultado.ok = true;
} catch (error) {
  resultado.error = String(error?.stack ?? error).slice(0, 1500);
} finally {
  ventana?.kill();
  // Si algo falló a medias, no dejar la instalación en el perfil.
  if (existsSync(join(programa, "uninstall.exe"))) {
    try {
      execFileSync(join(programa, "uninstall.exe"), ["/S"], { env, stdio: "ignore" });
      await hasta(() => !existsSync(join(programa, "af-app.exe")), 120_000, "desinstalar al limpiar");
    } catch {}
  }
  console.log(JSON.stringify(resultado, null, 2));
  await espera(1000);
  rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  process.exitCode = resultado.ok ? 0 : 1;
}
