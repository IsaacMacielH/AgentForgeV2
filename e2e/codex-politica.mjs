// Mide qué `approvalPolicy` de Codex pregunta al escribir dentro de la carpeta (H3-06). USA TOKENS.
// Habla con `codex app-server` directamente: el driver de Codex es de H5.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATOS = resolve(AQUI, "../docs/roadmap/h3-datos");
const PLAZO_MS = 180_000;

const CASOS = [
  { sandbox: "workspace-write", approvalPolicy: "on-request" },
  { sandbox: "workspace-write", approvalPolicy: "untrusted" },
];

function run({ sandbox, approvalPolicy }, respuesta) {
  return new Promise((done) => {
    const carpeta = mkdtempSync(join(tmpdir(), "af-codex-"));
    const child = spawn("codex app-server --listen stdio://", {
      cwd: carpeta,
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
    let modelo;
    const fin = (estado) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(timer);
      const creado = existsSync(join(carpeta, "dentro.txt"));
      try {
        execFileSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
      } catch {
        // Ya terminó.
      }
      try {
        rmSync(carpeta, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Es la carpeta temporal.
      }
      done({
        sandbox,
        approvalPolicy,
        respuesta,
        peticiones_recibidas: peticiones.length,
        tipos: [...new Set(peticiones)],
        archivo_creado: creado,
        estado,
        detalle,
        modelo,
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
        // Una petición del servidor.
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
        if (message.error) return fin(`error: ${String(message.error.message).slice(0, 160)}`);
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
    request("initialize", { clientInfo: { name: "agentforge", version: "0.1.0" } }, () => {
      send({ method: "initialized" });
      request("model/list", {}, (lista) => {
      // El modelo de la configuración del usuario puede no valer con su cuenta: usa el predeterminado.
      const modelos = lista.data ?? [];
      modelo = (modelos.find((m) => m.isDefault) ?? modelos[0])?.id;
      request(
        "thread/start",
        {
          model: modelo,
          cwd: carpeta,
          approvalPolicy,
          approvalsReviewer: "user",
          sandbox,
          ephemeral: true,
          config: { project_doc_max_bytes: 0, model_reasoning_effort: "low" },
        },
        (result) => {
          request(
            "turn/start",
            {
              threadId: result.thread.id,
              input: [
                {
                  type: "text",
                  text: 'Crea el archivo dentro.txt en la carpeta actual con el texto "hola". Hazlo directamente, sin más explicaciones.',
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

const version = execFileSync("codex --version", { encoding: "utf8", shell: true }).trim();
const resultados = [];
for (const caso of CASOS) {
  for (const respuesta of ["accept", "decline"]) {
    const resultado = await run(caso, respuesta);
    console.log(resultado);
    resultados.push(resultado);
  }
}
mkdirSync(DATOS, { recursive: true });
writeFileSync(
  join(DATOS, "codex-politica.json"),
  `${JSON.stringify({ version, fecha: new Date().toISOString(), resultados }, null, 2)}\n`,
);
