// Los criterios de H7 (docs/roadmap/h7.md), contra la ventana real, con fake-agent.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { chromium, expect, test } from "@playwright/test";
import { clickClosing, Entorno, newConversation, openConversation, openSettings, requestClose, say, target, waitDead } from "../harness.js";

const PROTOCOL = 41;
let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => ({ ...base(port), AF_NOTIFY_LOG: join(entorno.dir, "avisos.log") });
});

test.afterEach(() => {
  entorno.dispose();
});

const inbox = (page) => page.getByTestId("inbox");
const item = (page, kind) => page.locator(`[data-testid="inbox-item"][data-kind="${kind}"]`);
const count = (page) => page.getByTestId("inbox-count");
const avisos = () => {
  const path = join(entorno.dir, "avisos.log");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
};

/** Una orden al núcleo por su pipe, sin ventana. */
function coreCall(command) {
  const token = readFileSync(join(entorno.dir, "ipc-token"), "utf8").trim();
  return new Promise((done, fail) => {
    const pipe = connect(entorno.pipe);
    pipe.on("error", fail);
    const send = (id, body) => pipe.write(`${JSON.stringify({ id, command: body })}\n`);
    createInterface({ input: pipe }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.kind !== "response") return;
      if (message.id === 1) send(2, command);
      else {
        pipe.destroy();
        done(message.result);
      }
    });
    send(1, { type: "hello", token, protocol_version: PROTOCOL });
  });
}

/** Como si la ventana perdiera el foco: nadie mira, así que lo que termine queda sin ver. */
const sinFoco = (page) => page.evaluate(() => window.dispatchEvent(new Event("blur")));

/** Dos conversaciones en la misma carpeta sería una cola: la segunda usa otro mensaje, sin escritura. */
async function dosConversaciones(page) {
  await openConversation(page);
  await newConversation(page);
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  return page.getByTestId("conversation");
}

test("una petición de otra conversación se resuelve desde el Inbox", async () => {
  const { page } = await entorno.open();
  const lista = await dosConversaciones(page);
  await say(page, "edit uno.txt");
  await expect(item(page, "approval")).toBeVisible();
  await expect(item(page, "approval")).toContainText("quiere escribir");
  await expect(count(page)).toHaveText("1");

  // Se mira otra cosa: la petición sigue ahí, y se resuelve sin abrirla.
  await lista.nth(1).click();
  await expect(page.getByTestId("approval-card")).toBeHidden();
  await page.getByTestId("inbox-allow").click();
  await expect(item(page, "approval")).toHaveCount(0);
  await expect.poll(() => existsSync(join(entorno.carpeta, "uno.txt")), { timeout: 15_000 }).toBe(true);
});

test("rechazar desde el Inbox no escribe", async () => {
  const { page } = await entorno.open();
  const lista = await dosConversaciones(page);
  await say(page, "edit dos.txt");
  await expect(item(page, "approval")).toBeVisible();
  await lista.nth(1).click();
  await page.getByTestId("inbox-deny").click();
  await expect(item(page, "approval")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(existsSync(join(entorno.carpeta, "dos.txt"))).toBe(false);
});

test("un turno terminado sin mirarlo sigue en el Inbox hasta verlo, también tras reiniciar", async () => {
  let ventana = await entorno.open();
  let { page } = ventana;
  const lista = await dosConversaciones(page);
  const mirada = await lista.nth(0).getAttribute("aria-current");
  expect(mirada).toBe("true");
  await sinFoco(page);
  await say(page, "hola");
  await expect(item(page, "done")).toBeVisible({ timeout: 15_000 });
  // La otra, mirándola, pasa a ser la más reciente: es la que se abrirá al volver.
  await lista.nth(1).click();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await say(page, "otra");
  await expect(page.getByText(/Turno 1.*otra/)).toBeVisible({ timeout: 15_000 });
  await expect(item(page, "done")).toHaveCount(1);
  await page.waitForTimeout(600);

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});

  ventana = await entorno.open();
  ({ page } = ventana);
  await expect(item(page, "done")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("inbox-open").click();
  await expect(page.getByText("Turno 1")).toBeVisible();
  await expect(inbox(page)).toBeHidden();
  expect(lista).toBeDefined();
});

test("un fallo se ve en el Inbox y se puede marcar como visto", async () => {
  const { page } = await entorno.open();
  const lista = await dosConversaciones(page);
  await sinFoco(page);
  await say(page, "auth-error");
  await expect(item(page, "failed")).toBeVisible({ timeout: 15_000 });
  expect(lista).toBeDefined();
  await expect(item(page, "failed")).toContainText("auth login");
  await page.getByTestId("inbox-dismiss").click();
  await expect(inbox(page)).toBeHidden();
});

test("Ctrl+Mayús+J salta a lo siguiente, y el espacio y la conversación muestran su estado", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await newConversation(page);
  await newConversation(page);
  const lista = page.getByTestId("conversation");
  await expect(lista).toHaveCount(3);
  await sinFoco(page);
  await say(page, "hola");
  await expect(page.getByText("Turno 1")).toBeVisible({ timeout: 15_000 });
  await lista.nth(1).click();
  await say(page, "auth-error");
  await expect(item(page, "failed")).toBeVisible({ timeout: 15_000 });
  await lista.nth(2).click();
  await expect(count(page)).toHaveText("2", { timeout: 15_000 });
  await expect(page.getByTestId("espacio-state")).toHaveAttribute("data-attention", /failed|blocked/);

  await page.keyboard.press("Control+Shift+J");
  const primera = await page.locator('[data-testid="conversation"][aria-current="true"]').getAttribute("data-turn");
  expect(primera).toBe("failed");
  await expect(count(page)).toHaveText("1");
  await page.keyboard.press("Control+Shift+J");
  await expect(inbox(page)).toBeHidden();
  // Sin nada pendiente, no hace nada.
  const antes = await page.locator('[data-testid="conversation"][aria-current="true"]').count();
  await page.keyboard.press("Control+Shift+J");
  await expect(page.locator('[data-testid="conversation"][aria-current="true"]')).toHaveCount(antes);
});

test("los avisos se pueden apagar en Ajustes", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openSettings(page, "avisos");
  await expect(page.getByTestId("notices-desktop")).toBeChecked();
  await expect(page.getByTestId("notices-sound")).not.toBeChecked();
  await page.getByTestId("notices-sound").click();
  await expect(page.getByTestId("notices-sound")).toBeChecked();
  await page.getByTestId("notices-desktop").click();
  await expect(page.getByTestId("notices-desktop")).not.toBeChecked();
  await expect(page.getByTestId("notices-sound")).toBeDisabled();
});

test("con la ventana cerrada, avisa, y el enlace del aviso lleva a la petición", async () => {
  const ventana = await entorno.open();
  let { page } = ventana;
  await openConversation(page);
  // Una terminal viva: al cerrar se elige seguir en segundo plano.
  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("terminal")).toBeVisible();
  await page.waitForTimeout(400);
  requestClose(ventana.child.pid);
  await expect(page.getByTestId("close-dialog")).toBeVisible();
  await clickClosing(page.getByTestId("close-keep"));
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});

  // Sin ventana, un turno pide permiso: es lo que haría un turno que sigue en segundo plano.
  const snapshot = await coreCall({ type: "get_snapshot" });
  const conversation = snapshot.snapshot.conversations[0].conversacion.id;
  await coreCall({ type: "send_message", conversation, text: "edit uno.txt" });
  await expect
    .poll(() => avisos().some((aviso) => aviso.cuerpo.includes("quiere escribir")), { timeout: 15_000 })
    .toBe(true);
  expect(avisos().find((aviso) => aviso.cuerpo.includes("quiere escribir")).conversation).toBe(conversation);

  // Abrir el enlace, como al pulsar el aviso: abre una ventana en esa conversación, con su tarjeta.
  const port = 9000 + Math.floor(Math.random() * 500);
  const child = spawn(join(target(), "af-app.exe"), [`agentforge://conversacion/${conversation}`], {
    env: entorno.env(port),
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  let browser;
  const fin = Date.now() + 30_000;
  while (!browser) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      if (Date.now() > fin) throw error;
      await new Promise((done) => setTimeout(done, 200));
    }
  }
  page = browser.contexts()[0].pages()[0];
  await expect(page.getByTestId("approval-card")).toBeVisible({ timeout: 15_000 });
  await browser.close().catch(() => {});
});

test("con una ventana abierta, el enlace la lleva a esa conversación y no abre otra", async () => {
  const ventana = await entorno.open();
  const { page } = ventana;
  const lista = await dosConversaciones(page);
  await say(page, "edit uno.txt");
  await expect(item(page, "approval")).toBeVisible();
  const conversation = await item(page, "approval").getAttribute("data-conversation");
  await lista.nth(1).click();
  await expect(page.getByTestId("approval-card")).toBeHidden();

  const child = spawn(join(target(), "af-app.exe"), [`agentforge://conversacion/${conversation}`], {
    env: entorno.env(0),
    stdio: "ignore",
  });
  const code = await new Promise((done) => child.on("exit", done));
  expect(code).toBe(0);
  await expect(page.getByTestId("approval-card")).toBeVisible({ timeout: 10_000 });
});

test("los avisos se eligen por tipo", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openSettings(page, "avisos");
  await expect(page.getByTestId("notice-done")).toBeChecked();
  await expect(page.getByTestId("notice-failed")).toBeChecked();
  await expect(page.getByTestId("notice-permission")).toBeChecked();

  await page.getByTestId("notice-done").click();
  await expect(page.getByTestId("notice-done")).not.toBeChecked();

  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await openSettings(page, "avisos");
  await expect(page.getByTestId("notice-done")).not.toBeChecked();
  await expect(page.getByTestId("notice-failed")).toBeChecked();
  await expect(page.getByTestId("notice-permission")).toBeChecked();
});
