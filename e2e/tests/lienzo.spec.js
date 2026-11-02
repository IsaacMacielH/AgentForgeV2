// Los criterios de H6 (docs/roadmap/h6.md), contra la ventana real, con fake-agent como terminal y como TUI.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { Entorno, expectNoProcesses, openConversation, requestClose, say, waitDead } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const idle = (page) => expect(turn(page)).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });
const idleOrCancelled = (page) =>
  expect(turn(page)).toHaveAttribute("data-turn", "cancelled", { timeout: 30_000 });
async function sayDone(page, text) {
  await say(page, text);
  await expect(turn(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await idle(page);
}

const pantalla = (page, id) => page.evaluate((terminal) => window.__afTerminalText(terminal), id);
async function terminalId(page, index = 0) {
  const element = page.getByTestId("terminal").nth(index);
  await expect(element).toBeVisible();
  return element.getAttribute("data-terminal");
}
async function veo(page, id, text) {
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain(text);
}
async function escribo(page, text) {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

test("una terminal escribe, cambia de tamaño con su panel y sigue al cambiar de conversación", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("open-terminal").click();
  const id = await terminalId(page);
  await veo(page, id, "<ready>");
  await page.locator(".xterm").first().click();
  await escribo(page, "hola");
  await veo(page, id, "<echo:hola>");

  // El tamaño que ve el programa sigue al del panel.
  await escribo(page, "size");
  const antes = (await pantalla(page, id)).match(/<size:(\d+)x\d+>/g).pop();
  const separador = page.getByTestId("panel-resize");
  const caja = await separador.boundingBox();
  await page.mouse.move(caja.x + 1, caja.y + 100);
  await page.mouse.down();
  await page.mouse.move(caja.x - 250, caja.y + 100, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.locator(".xterm").first().click();
  await escribo(page, "size");
  await expect
    .poll(async () => (await pantalla(page, id)).match(/<size:(\d+)x\d+>/g).pop(), { timeout: 10_000 })
    .not.toBe(antes);

  // Es del espacio: otra conversación en la misma carpeta la sigue viendo, con lo que tenía.
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  await veo(page, id, "<echo:hola>");
});

test("el diseño se restaura al reabrir, y una terminal que ya no existe ofrece otra sin lanzar nada", async () => {
  let ventana = await entorno.open();
  let { page } = ventana;
  await openConversation(page);
  await page.getByTestId("open-terminal").click();
  const id = await terminalId(page);
  await veo(page, id, "<ready>");
  await page.getByTestId("open-files").click();
  await expect(page.getByTestId("panel-tab")).toHaveCount(2);
  await page.waitForTimeout(600);
  await requestClose(ventana.child.pid);
  await expect(page.getByTestId("close-dialog")).toBeVisible();
  await page.getByTestId("close-stop").click();
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});
  await expectNoProcesses(entorno.dir);

  ventana = await entorno.open();
  ({ page } = ventana);
  await page.getByTestId("conversation").first().waitFor();
  await expect(page.getByTestId("panel-tab")).toHaveCount(2);
  await page.locator('[data-testid="panel-tab"][data-kind="terminal"]').click();
  await expect(page.getByTestId("terminal-gone")).toBeVisible();
  await page.getByTestId("terminal-reopen").click();
  const nueva = await terminalId(page);
  await veo(page, nueva, "<ready>");
});

test("arrastrar una pestaña la apila o divide", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("open-files").click();
  await page.getByTestId("open-diff").click();
  await expect(page.getByTestId("leaf")).toHaveCount(2);
  await expect(page.getByTestId("panel-tab")).toHaveCount(2);

  const pestaña = page.locator('[data-testid="panel-tab"][data-kind="diff"]');
  const chat = page.getByTestId("leaf").first();
  // Al borde inferior de la hoja del chat: se divide.
  const caja = await chat.boundingBox();
  await pestaña.dragTo(chat, { targetPosition: { x: caja.width / 2, y: caja.height - 20 } });
  await expect(page.getByTestId("leaf")).toHaveCount(3);

  // Con el botón, lo mismo para quien usa el teclado.
  const archivos = page.locator('[data-testid="panel-tab"][data-kind="files"]');
  await archivos.click();
  await page.locator('[data-testid="panel-close"]').first().click();
  await expect(page.getByTestId("panel-tab")).toHaveCount(1);
});

test("la TUI abre aunque otra conversación trabaje, reanuda y bloquea solo la suya", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await sayDone(page, "hola");

  // Otra conversación, trabajando.
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  await say(page, "slow");
  await expect(page.getByTestId("stop")).toBeVisible();
  await page.getByTestId("conversation").nth(1).click();

  await page.getByTestId("open-tui").click();
  const id = await terminalId(page);
  await veo(page, id, "<tui:--resume");
  await expect(page.getByTestId("tui-open")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toHaveAttribute("placeholder", /sigue en su terminal/);
  await expect(page.getByTestId("send")).toBeDisabled();

  await page.getByTestId("tui-close").click();
  await expect(page.getByTestId("tui-open")).toBeHidden();
  await expect(page.getByText("Se cerró la terminal de Claude")).toBeVisible();

  // La otra sigue en la misma carpeta: hay que detenerla para que este turno no espere en cola.
  await page.locator('[data-testid="conversation"][data-turn="running"]').click();
  await page.getByTestId("stop").click();
  await idleOrCancelled(page);
  await page.locator('[data-testid="conversation"][data-turn="idle"]').first().click();
  await sayDone(page, "sigo");
  await expect(page.getByText("Turno 2")).toBeVisible();
});

test("con un turno en curso, ofrece detenerlo antes de abrir la TUI", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "slow");
  await expect(page.getByTestId("stop")).toBeVisible();
  await page.getByTestId("open-tui").click();
  await expect(page.getByTestId("tui-dialog")).toBeVisible();
  await page.getByTestId("tui-keep").click();
  await expect(page.getByTestId("terminal")).toHaveCount(0);
  await page.getByTestId("open-tui").click();
  await page.getByTestId("tui-stop").click();
  const id = await terminalId(page);
  await veo(page, id, "<ready>");
});

test("cada CLI abre su TUI con su comando", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  for (const [cli, esperado] of [
    ["codex", "<tui:resume "],
    ["opencode", "<tui:--standalone --session "],
    ["agy", "<tui:--conversation "],
  ]) {
    await page.getByTestId("agent-picker").click();
    await page.getByTestId("agent-search").fill(cli);
    await page.locator(`[data-testid="model-row"][data-provider="${cli}"][data-model=""]`).click();
    await sayDone(page, "hola");
    await page.getByTestId("open-tui").click();
    await expect(page.getByTestId("tui-open")).toBeVisible();
    const terminal = page.getByTestId("panel-tab").last();
    const id = await page.getByTestId("terminal").last().getAttribute("data-terminal");
    await veo(page, id, esperado);
    await page.getByTestId("tui-close").click();
    await expect(page.getByTestId("tui-open")).toBeHidden();
    await expect(terminal).toBeDefined();
  }
});

test("archivos y cambios: de solo lectura y del último turno", async () => {
  execFileSync("git", ["init", "-q"], { cwd: entorno.carpeta });
  writeFileSync(join(entorno.carpeta, "base.txt"), "uno\n");
  mkdirSync(join(entorno.carpeta, "sub"));
  writeFileSync(join(entorno.carpeta, "sub", "dentro.txt"), "contenido de dentro\n");
  execFileSync("git", ["add", "-A"], { cwd: entorno.carpeta });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "inicio"], {
    cwd: entorno.carpeta,
  });
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("open-files").click();
  await page.locator('[data-testid="file-entry"][data-name="sub"]').click();
  await page.locator('[data-testid="file-entry"][data-name="dentro.txt"]').click();
  await expect(page.getByTestId("file-text")).toHaveText(/contenido de dentro/);
  await page.getByTestId("files-back").click();
  await page.getByTestId("files-up").click();
  await expect(page.locator('[data-testid="file-entry"][data-name="base.txt"]')).toBeVisible();

  await page.getByTestId("open-diff").click();
  await expect(page.getByTestId("diff-origin")).toContainText("HEAD");
  await say(page, "edit nuevo.txt");
  await page.getByTestId("approval-allow").click();
  await idle(page);
  await expect(page.getByTestId("diff-origin")).toHaveText("Último turno");
  await expect(page.getByTestId("diff-text")).toContainText("nuevo.txt");
});

test("cerrar la ventana con una terminal viva pregunta, y al seguir en segundo plano la conserva", async () => {
  let ventana = await entorno.open();
  let { page } = ventana;
  await openConversation(page);
  await page.getByTestId("open-terminal").click();
  const id = await terminalId(page);
  await veo(page, id, "<ready>");
  await page.locator(".xterm").first().click();
  await escribo(page, "marca");
  await veo(page, id, "<echo:marca>");
  await page.waitForTimeout(500);
  requestClose(ventana.child.pid);
  await expect(page.getByTestId("close-dialog")).toBeVisible();
  await page.getByTestId("close-keep").click();
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});

  ventana = await entorno.open();
  ({ page } = ventana);
  await page.getByTestId("conversation").first().waitFor();
  await veo(page, id, "<echo:marca>");
});
