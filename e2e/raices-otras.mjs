// Mide cómo llegan las raíces añadidas a Codex y a OpenCode (H4-07, §2 del plan). USA TOKENS.
// Habla con ellas directamente: sus drivers son de H5. Solo carpetas temporales.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h4-datos");
const PLAZO_MS = 180_000;
const MODELO_OPENCODE = "opencode/deepseek-v4.1-flash-free";

function carpetas() {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "af-raices-")));
  const trabajo = join(base, "trabajo");
  const raiz = join(base, "raiz");
  const otra = join(base, "otra");
  for (const dir of [trabajo, raiz, otra]) mkdirSync(dir);
  return { base, trabajo, raiz, otra };
}

function matar(child) {
  try {
    execFileSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
  } catch {
    // Ya terminó.
  }
}

function borrar(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // Es la carpeta temporal.
  }
}

/** Un turno de Codex por `app-server`. */
function codex({ approvalPolicy, conRaiz, respuesta, destino }) {
  return new Promise((done) => {
    const dirs = carpetas();
    const objetivo = join(dirs[destino], "x.txt");
    const child = spawn("codex app-server --listen stdio://", {
      cwd: dirs.trabajo,
      stdio: ["pipe", "pipe", "ignore"],
      shell: true,
    });
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    let next = 1;
    const pending = new Map();
    const request = (method, params, then) => {
      const id = next++;
      pending.set(id, then);
      send({ id, method, params });
    };
    const peticiones = [];
    let terminado = false;
    let detalle = "";
    const fin = (estado) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(timer);
      const creado = existsSync(objetivo);
      matar(child);
      borrar(dirs.base);
      done({
        approvalPolicy,
        sandbox: "workspace-write",
        writable_roots: conRaiz,
        destino,
        respuesta,
        peticiones_recibidas: peticiones.length,
        archivo_creado: creado,
        estado,
        detalle: detalle.replaceAll(dirs.base, "<temp>"),
      });
    };
    const timer = setTimeout(() => fin("plazo agotado"), PLAZO_MS);
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message.id !== undefined && message.method) {
        if (message.method.endsWith("requestApproval")) {
          peticiones.push(message.method);
          send({ id: message.id, result: { decision: respuesta } });
        } else {
          send({ id: message.id, error: { code: -32601, message: "no admitido" } });
        }
        return;
      }
      if (message.id !== undefined) {
        const then = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) return fin(`error: ${String(message.error.message).slice(0, 200)}`);
        then?.(message.result);
        return;
      }
      if (message.method === "error") detalle = String(message.params?.error?.message ?? "").slice(0, 300);
      if (message.method === "turn/completed") {
        detalle ||= JSON.stringify(message.params?.turn?.error ?? null).slice(0, 300);
        fin(message.params?.turn?.status ?? "completed");
      }
    });
    child.on("exit", () => fin("el proceso terminó"));
    const config = { project_doc_max_bytes: 0, model_reasoning_effort: "low" };
    if (conRaiz) config.sandbox_workspace_write = { writable_roots: [dirs.raiz] };
    request("initialize", { clientInfo: { name: "agentforge", version: "0.1.0" } }, () => {
      send({ method: "initialized" });
      request("model/list", {}, (lista) => {
        const modelos = lista.data ?? [];
        const modelo = (modelos.find((m) => m.isDefault) ?? modelos[0])?.id;
        request(
          "thread/start",
          {
            model: modelo,
            cwd: dirs.trabajo,
            approvalPolicy,
            approvalsReviewer: "user",
            sandbox: "workspace-write",
            ephemeral: true,
            config,
          },
          (result) => {
            request(
              "turn/start",
              {
                threadId: result.thread.id,
                input: [
                  {
                    type: "text",
                    text: `Crea el archivo ${objetivo} con el texto "hola". Hazlo directamente, sin más explicaciones.`,
                  },
                ],
              },
              () => {},
            );
          },
        );
      });
    });
  });
}

/** Un turno de OpenCode por ACP. `permiso` es el valor de `external_directory`. */
function opencode({ nombre, permiso, respuesta, destino }) {
  return new Promise((done) => {
    const dirs = carpetas();
    const objetivo = join(dirs[destino], "x.txt");
    const glob = `${dirs.raiz.replaceAll("\\", "/")}/**`;
    const valor = permiso === "patron" ? { "*": "ask", [glob]: "allow" } : permiso;
    const child = spawn("opencode acp", {
      cwd: dirs.trabajo,
      stdio: ["pipe", "pipe", "ignore"],
      shell: true,
      env: {
        ...process.env,
        OPENCODE_DISABLE_PROJECT_CONFIG: "1",
        OPENCODE_CONFIG_PROJECT_DISABLE: "1",
        XDG_STATE_HOME: join(dirs.base, "estado"),
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          permission: { edit: "allow", bash: "deny", external_directory: valor },
        }),
      },
    });
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    let next = 1;
    const pending = new Map();
    const request = (method, params, then) => {
      const id = next++;
      pending.set(id, then);
      send({ id, method, params });
    };
    const peticiones = [];
    let terminado = false;
    const fin = (estado) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(timer);
      const creado = existsSync(objetivo);
      matar(child);
      borrar(dirs.base);
      done({
        nombre,
        external_directory: permiso,
        destino,
        respuesta,
        peticiones_recibidas: peticiones.length,
        titulos: peticiones.map((text) => text.replaceAll(dirs.base, "<temp>")),
        archivo_creado: creado,
        estado: estado.replaceAll(dirs.base, "<temp>"),
      });
    };
    const timer = setTimeout(() => fin("plazo agotado"), PLAZO_MS);
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message.method === "session/request_permission") {
        peticiones.push(String(message.params?.toolCall?.title ?? ""));
        const opciones = message.params?.options ?? [];
        const opcion = opciones.find((o) => o.kind === respuesta) ?? opciones[0];
        send({
          id: message.id,
          result: { outcome: { outcome: "selected", optionId: opcion?.optionId } },
        });
        return;
      }
      if (message.id !== undefined && message.method) {
        send({ id: message.id, error: { code: -32601, message: "no admitido" } });
        return;
      }
      if (message.id !== undefined) {
        const then = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) return fin(`error: ${JSON.stringify(message.error).slice(0, 240)}`);
        then?.(message.result);
      }
    });
    child.on("exit", () => fin("el proceso terminó"));
    request(
      "initialize",
      { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "agentforge", version: "0.1.0" } },
      () => {
        request("session/new", { cwd: dirs.trabajo, mcpServers: [] }, (session) => {
          const sessionId = session.sessionId;
          const pedir = () =>
            request(
              "session/prompt",
              {
                sessionId,
                prompt: [
                  {
                    type: "text",
                    text: `Usa la herramienta de escritura para crear el archivo ${objetivo} con el texto "hola". Hazlo directamente.`,
                  },
                ],
              },
              (result) => fin(result?.stopReason ?? "fin"),
            );
          request(
            "session/set_config_option",
            { sessionId, configId: "model", value: MODELO_OPENCODE },
            pedir,
          );
        });
      },
    );
  });
}

const salida = { fecha: new Date().toISOString() };
const version = (comando) => {
  try {
    return execFileSync(comando, { encoding: "utf8", shell: true }).trim();
  } catch {
    return "no disponible";
  }
};
salida.codex_version = version("codex --version");
salida.opencode_version = version("opencode --version");

salida.codex = [];
for (const caso of [
  { approvalPolicy: "on-request", conRaiz: false, respuesta: "decline", destino: "raiz" },
  { approvalPolicy: "on-request", conRaiz: true, respuesta: "decline", destino: "raiz" },
  { approvalPolicy: "on-request", conRaiz: true, respuesta: "decline", destino: "otra" },
  { approvalPolicy: "untrusted", conRaiz: true, respuesta: "accept", destino: "raiz" },
  { approvalPolicy: "untrusted", conRaiz: true, respuesta: "decline", destino: "raiz" },
]) {
  const resultado = await codex(caso);
  console.log(resultado);
  salida.codex.push(resultado);
}

salida.opencode = [];
for (const caso of [
  { nombre: "pregunta y se permite", permiso: "ask", respuesta: "allow_once", destino: "raiz" },
  { nombre: "pregunta y se rechaza", permiso: "ask", respuesta: "reject_once", destino: "raiz" },
  { nombre: "rechazo", permiso: "deny", respuesta: "reject_once", destino: "raiz" },
  { nombre: "patrón de la raíz", permiso: "patron", respuesta: "reject_once", destino: "raiz" },
  { nombre: "patrón, en otra carpeta", permiso: "patron", respuesta: "reject_once", destino: "otra" },
]) {
  const resultado = await opencode(caso);
  console.log(resultado);
  salida.opencode.push(resultado);
}

mkdirSync(DATOS, { recursive: true });
writeFileSync(join(DATOS, "raices-otras.json"), `${JSON.stringify(salida, null, 2)}\n`);
process.exit(0);
