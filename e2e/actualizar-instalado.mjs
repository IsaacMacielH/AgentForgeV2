// Instalar una versión encima de otra con el núcleo en marcha (H10-04). Sin tokens: el agente es
// fake-agent.
//
// Instala la versión vieja en una carpeta temporal, abre una conversación, crea una concesión y cierra la
// ventana (el núcleo sigue). Instala la nueva encima, en silencio: el núcleo viejo debe apagarse. Arranca
// la app otra vez: la versión cambió y la conversación, sus mensajes y la concesión siguen ahí. Desinstala
// al terminar.
//
// Antes: `powershell -File e2e\empaquetar.ps1` y `powershell -File e2e\empaquetar.ps1 -Version 0.1.1`.
//
// node actualizar-instalado.mjs [viejo.exe nuevo.exe]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  ACCESO,
  NOMBRE,
  TARGET,
  arrancar,
  desinstalar,
  entrada,
  espera,
  hasta,
  instaladores,
  powershell,
  procesosEn,
} from "./instalacion.js";

const version = (ruta) => basename(ruta).match(/_(\d+\.\d+\.\d+)_/)?.[1];
const [viejo, nuevo] = process.argv[3]
  ? [resolve(process.argv[2]), resolve(process.argv[3])]
  : (() => {
      const lista = instaladores().sort((a, b) => version(a).localeCompare(version(b), undefined, { numeric: true }));
      return [lista[0], lista.at(-1)];
    })();

const raiz = mkdtempSync(join(tmpdir(), "af-actualizar-"));
const programa = join(raiz, "programa");
const datos = join(raiz, "datos");
const proyecto = join(raiz, "proyecto");
mkdirSync(datos);
mkdirSync(proyecto);
const env = {
  ...process.env,
  AF_DATA_DIR: datos,
  AF_PIPE: `\\\\.\\pipe\\af-actualizar-${process.pid}`,
  AF_FAKE_AGENT: join(TARGET, "debug", "fake-agent.exe"),
  AF_NO_DISCOVERY: "1",
  AF_NOTIFY_LOG: join(datos, "avisos.log"),
};
const vivo = (pid) => powershell(`[bool](Get-Process -Id ${pid} -ErrorAction SilentlyContinue)`) === "True";
const resultado = { viejo: basename(viejo), nuevo: basename(nuevo) };
const abiertas = [];
try {
  if (version(viejo) === version(nuevo)) throw new Error("hacen falta dos instaladores de versiones distintas");
  if (existsSync(ACCESO) || entrada()) throw new Error(`${NOMBRE} ya está instalado: desinstálalo antes`);

  // 1. La versión vieja, con datos.
  execFileSync(viejo, ["/S", `/D=${programa}`], { env, stdio: "ignore" });
  resultado.entrada_vieja = entrada();
  const primera = await arrancar(programa, env);
  abiertas.push(primera.ventana);
  const creada = await primera.nucleo.call({ type: "create_conversation", folder: proyecto });
  const conversation = creada.info.conversacion.id;
  await primera.nucleo.call({ type: "send_message", conversation, text: "antes de actualizar" });
  const antes = await hasta(
    async () => {
      const pagina = await primera.nucleo.call({ type: "get_messages", conversation, before: null, limit: 20 });
      return pagina.messages?.length >= 2 && pagina.messages.length;
    },
    60_000,
    "la respuesta del agente",
  );
  const concesion = {
    type: "add_grant",
    efecto: "deny",
    sujeto: { tipo: "comando", patron: "prueba-de-actualizar *" },
    ambito: { tipo: "todas" },
  };
  await primera.nucleo.call(concesion);
  const nucleoViejo = primera.nucleo.pid;
  primera.nucleo.cerrar();
  primera.ventana.kill();
  await espera(1500);
  resultado.nucleo_viejo_vivo_con_la_ventana_cerrada = vivo(nucleoViejo);
  if (!resultado.nucleo_viejo_vivo_con_la_ventana_cerrada) throw new Error("el núcleo viejo no siguió en marcha");

  // 2. La nueva encima, en silencio: apaga el núcleo viejo antes de copiar.
  execFileSync(nuevo, ["/S", `/D=${programa}`], { env, stdio: "ignore" });
  await hasta(() => !vivo(nucleoViejo), 30_000, "que se apague el núcleo viejo");
  resultado.entrada_nueva = entrada();
  if (!resultado.entrada_nueva.includes(`|${version(nuevo)}|`)) throw new Error("la versión instalada no cambió");

  // 3. La app nueva: los datos siguen ahí.
  const segunda = await arrancar(programa, env);
  abiertas.push(segunda.ventana);
  resultado.nucleo_nuevo_es_otro = segunda.nucleo.pid !== nucleoViejo;
  const pagina = await segunda.nucleo.call({ type: "get_messages", conversation, before: null, limit: 20 });
  resultado.mensajes = { antes, despues: pagina.messages?.length };
  const foto = await segunda.nucleo.call({ type: "get_snapshot" });
  resultado.concesion_conservada = foto.snapshot.grants.some(
    (grant) => grant.sujeto?.patron === "prueba-de-actualizar *" && grant.efecto === "deny",
  );
  segunda.nucleo.cerrar();
  if (resultado.mensajes.despues !== antes) throw new Error("se perdieron mensajes");
  if (!resultado.concesion_conservada) throw new Error("se perdió la concesión");
  if (!resultado.nucleo_nuevo_es_otro) throw new Error("sigue el mismo núcleo");

  // 4. Desinstalar.
  segunda.ventana.kill();
  await desinstalar(programa, env);
  await hasta(() => procesosEn(programa).length === 0, 30_000, "que no quede ningún proceso");
  resultado.ok = true;
} catch (error) {
  resultado.error = String(error?.stack ?? error).slice(0, 1500);
} finally {
  for (const ventana of abiertas) ventana.kill();
  if (existsSync(join(programa, "uninstall.exe"))) {
    try {
      await desinstalar(programa, env);
    } catch {}
  }
  console.log(JSON.stringify(resultado, null, 2));
  await espera(1000);
  rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  process.exitCode = resultado.ok ? 0 : 1;
}
