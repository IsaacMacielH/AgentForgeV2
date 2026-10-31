// Servidor MCP mínimo que corre dentro de WSL y responde a la herramienta approve.
// Política en AF_POLICY (allow o deny). Cada llamada se añade a AF_APPROVE_LOG.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const POLICY = process.env.AF_POLICY ?? "allow";
const LOG = process.env.AF_APPROVE_LOG;

const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");

const TOOL = {
  name: "approve",
  description: "Decide si se permite una herramienta.",
  inputSchema: {
    type: "object",
    properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } },
    required: ["tool_name", "input"],
  },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = msg;
  if (method === "initialize") {
    reply(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "agentforge", version: "0.0.0" } });
  } else if (method === "tools/list") {
    // Sin ttlMs ni cacheScope, Claude oculta las herramientas (V1, providers/claude.md §2.6).
    reply(id, { tools: [TOOL], ttlMs: 0, cacheScope: "private" });
  } else if (method === "tools/call") {
    const a = params.arguments ?? {};
    if (LOG) {
      const entrada = { t: Date.now(), tool_name: a.tool_name, input_keys: Object.keys(a.input ?? {}), tool_use_id: a.tool_use_id ?? null, input: a.input, otros: Object.keys(a).filter((k) => !["tool_name", "input", "tool_use_id"].includes(k)) };
      appendFileSync(LOG, JSON.stringify(entrada) + "\n");
    }
    const decision = POLICY === "deny" ? { behavior: "deny", message: "Rechazado en la medición de H0." } : { behavior: "allow", updatedInput: a.input ?? {} };
    reply(id, { content: [{ type: "text", text: JSON.stringify(decision) }] });
  } else if (id !== undefined) {
    reply(id, {});
  }
});
