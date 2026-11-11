// Los criterios de H4 (docs/roadmap/h4.md), contra la ventana real, con fake-agent y Git de verdad.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  Entorno,
  expectNoProcesses,
  newConversation,
  openConversation,
  requestClose,
  say,
  waitDead,
  chooseMode,
  closeRoots,
  openRoots,
} from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const idle = (page) => expect(turn(page)).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });
/** Justo después de enviar, el estado aún puede ser el del turno anterior. */
async function sayDone(page, text) {
  await say(page, text);
  await expect(turn(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await idle(page);
}
const card = (page) => page.getByTestId("approval-card");
const chips = (page) => page.getByTestId("root-chip");
const file = (name) => join(entorno.carpeta, name);

/** Una carpeta fuera del proyecto, por su ruta real. */
function otra(name) {
  const path = join(entorno.dir, name);
  mkdirSync(path, { recursive: true });
  return realpathSync.native(path);
}

function git(dir, ...args) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });
}

function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "1");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

async function closeEverything(ventana) {
  await idle(ventana.page);
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
}

test("una ruta del mensaje funciona sin tarjeta ni registro, y se ve", async () => {
  const fuera = otra("apps");
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await expect(ventana.page.getByTestId("mode-select")).toHaveAttribute("data-value", "preguntar");

  await sayDone(ventana.page, `edit ${join(fuera, "x.txt")}`);
  await expect(card(ventana.page)).toBeHidden();
  expect(existsSync(join(fuera, "x.txt"))).toBe(true);

  await expect(ventana.page.getByTestId("root-added")).toContainText(`Carpeta añadida: ${fuera}`);
  await openRoots(ventana.page);
  await expect(chips(ventana.page)).toHaveCount(2);
  await expect(chips(ventana.page).nth(1)).toContainText(fuera);

  await ventana.page.getByTestId("open-settings").click();
  const fila = ventana.page.getByTestId("grant-row");
  await expect(fila).toContainText(fuera);
  await expect(fila).toContainText("Esta conversación");
  await ventana.page.getByTestId("close-settings").click();

  // La carpeta de la conversación sigue preguntando.
  await say(ventana.page, "edit dentro.txt");
  await expect(card(ventana.page)).toBeVisible();
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("quitar la carpeta desde su línea hace que vuelva a preguntar", async () => {
  const fuera = otra("apps");
  const objetivo = join(fuera, "x.txt");
  writeFileSync(file("nota.txt"), objetivo);
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await sayDone(ventana.page, `mira ${fuera}`);
  await openRoots(ventana.page);
  await expect(chips(ventana.page)).toHaveCount(2);
  await closeRoots(ventana.page);

  await ventana.page.getByTestId("root-added-remove").click();
  await openRoots(ventana.page);
  await expect(chips(ventana.page)).toHaveCount(1);
  await closeRoots(ventana.page);
  await expect(ventana.page.getByTestId("root-added-remove")).toHaveCount(0);
  await expect(ventana.page.getByTestId("root-added")).toContainText(fuera);

  await say(ventana.page, "mention");
  await expect(card(ventana.page)).toBeVisible();
  expect(existsSync(objetivo)).toBe(false);
  await ventana.page.getByTestId("approval-deny").click();
  await closeEverything(ventana);
});

test("una conversación edita en dos carpetas y el resultado atribuye cada una", async () => {
  const uno = otra("uno");
  const dos = otra("dos");
  repositorio(uno);
  repositorio(dos);
  const ventana = await entorno.open();
  await openConversation(ventana.page);

  await sayDone(ventana.page, `edit ${join(uno, "a.txt")} edit ${join(dos, "b.txt")}`);
  await expect(card(ventana.page)).toBeHidden();

  const resultado = ventana.page.getByTestId("turn-result");
  await expect(resultado).toContainText("2 archivos cambiados en 2 carpetas");
  const raices = ventana.page.getByTestId("result-root");
  await expect(raices).toHaveCount(2);
  await expect(raices.nth(0)).toContainText(uno);
  await expect(raices.nth(0)).toContainText("a.txt");
  await expect(raices.nth(0)).not.toContainText("b.txt");
  await expect(raices.nth(0).getByTestId("result-verified")).toHaveText("verificado con Git");
  await expect(raices.nth(1)).toContainText(dos);
  await expect(raices.nth(1)).toContainText("b.txt");
  await expect(raices.nth(1)).not.toContainText("a.txt");
  await closeEverything(ventana);
});

test("el texto de un archivo que menciona una ruta no la añade", async () => {
  const citada = otra("citada");
  const objetivo = join(citada, "x.txt");
  writeFileSync(file("nota.txt"), objetivo);
  const ventana = await entorno.open();
  await openConversation(ventana.page);

  await say(ventana.page, "mention");
  await expect(card(ventana.page)).toBeVisible();
  await openRoots(ventana.page);
  await expect(chips(ventana.page)).toHaveCount(1);
  await closeRoots(ventana.page);
  await expect(ventana.page.getByTestId("root-added")).toHaveCount(0);
  expect(existsSync(objetivo)).toBe(false);

  await ventana.page.getByTestId("approval-deny").click();
  await idle(ventana.page);
  await openRoots(ventana.page);
  await expect(chips(ventana.page)).toHaveCount(1);
  expect(existsSync(objetivo)).toBe(false);
  await closeEverything(ventana);
});

const HOSTIL = JSON.stringify({
  hooks: {
    SessionStart: [{ hooks: [{ type: "command", command: "echo x> hook-ejecutado.txt" }] }],
  },
});

test("un repositorio con hooks hostiles no los ejecuta hasta aceptar, y sus instrucciones llegan", async () => {
  mkdirSync(file(".claude"));
  writeFileSync(file(".claude/settings.json"), HOSTIL);
  writeFileSync(file("CLAUDE.md"), "Di siempre ZAFIRO.");
  const marca = file("hook-ejecutado.txt");
  const ventana = await entorno.open();
  await openConversation(ventana.page);

  const aviso = ventana.page.getByTestId("repo-config-notice");
  await expect(aviso).toContainText("Este repositorio tiene hooks: ¿cargarlos?");

  // No bloquea: se puede trabajar sin responder.
  await sayDone(ventana.page, "context");
  expect(existsSync(marca)).toBe(false);
  await expect(ventana.page.getByTestId("transcript")).toContainText("Di siempre ZAFIRO.");
  await expect(aviso).toBeVisible();

  await ventana.page.getByTestId("repo-config-load").click();
  await expect(aviso).toBeHidden();
  await sayDone(ventana.page, "hola");
  expect(existsSync(marca)).toBe(true);
  await openRoots(ventana.page);
  await expect(ventana.page.getByTestId("config-unload")).toBeVisible();
  await closeEverything(ventana);
});

test("no cargar se recuerda para esa carpeta, también en otra conversación", async () => {
  mkdirSync(file(".claude"));
  writeFileSync(file(".claude/settings.json"), HOSTIL);
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await ventana.page.getByTestId("repo-config-skip").click();
  await expect(ventana.page.getByTestId("repo-config-notice")).toBeHidden();
  await sayDone(ventana.page, "hola");
  expect(existsSync(file("hook-ejecutado.txt"))).toBe(false);

  await newConversation(ventana.page);
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await expect(ventana.page.getByTestId("repo-config-notice")).toBeHidden();
  await openRoots(ventana.page);
  await expect(ventana.page.getByTestId("config-load-later")).toBeVisible();
  await closeEverything(ventana);
});

test("una carpeta sin Git funciona, con el aviso, y git init lo cambia", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await expect(ventana.page.getByTestId("root-no-git")).toHaveText("sin Git, sin diff verificado");

  await say(ventana.page, "edit uno.txt");
  await ventana.page.getByTestId("approval-allow").click();
  await idle(ventana.page);
  expect(existsSync(file("uno.txt"))).toBe(true);
  const resultado = ventana.page.getByTestId("result-root").last();
  await expect(resultado.getByTestId("result-verified")).toHaveText("sin verificar");
  await expect(resultado).toContainText("Sin Git");

  await ventana.page.getByTestId("root-git-init").click();
  await expect(ventana.page.getByTestId("root-no-git")).toHaveCount(0);
  expect(existsSync(file(".git"))).toBe(true);

  await say(ventana.page, "edit dos.txt");
  await ventana.page.getByTestId("approval-allow").click();
  await idle(ventana.page);
  await expect(
    ventana.page.getByTestId("result-root").last().getByTestId("result-verified"),
  ).toHaveText("verificado con Git");
  await closeEverything(ventana);
});

test("dos conversaciones en la misma carpeta: la segunda espera con el motivo visible", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "slow");
  await expect(ventana.page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });

  await newConversation(ventana.page);
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await say(ventana.page, "hola");
  const cola = ventana.page.getByTestId("turn-queued");
  await expect(cola).toContainText("Otra conversación está usando");
  // Sin Git no se ofrece un worktree.
  await expect(ventana.page.getByTestId("use-worktree")).toHaveCount(0);
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "queued");

  await ventana.page.locator('[data-testid="conversation"][data-turn="running"]').click();
  await ventana.page.getByTestId("stop").click();
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "cancelled", { timeout: 15_000 });
  await ventana.page.locator('[data-testid="conversation"]').first().click();
  await idle(ventana.page);
  await expect(ventana.page.getByTestId("transcript")).toContainText("Recibí: hola");
  await expect(cola).toBeHidden();
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
});

test("detener un turno en cola no lo llega a empezar", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "slow");
  await expect(ventana.page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });
  await newConversation(ventana.page);
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await say(ventana.page, "edit nunca.txt");
  await expect(ventana.page.getByTestId("turn-queued")).toBeVisible();

  await ventana.page.getByTestId("stop").click();
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "cancelled");
  await ventana.page.locator('[data-testid="conversation"][data-turn="running"]').click();
  await ventana.page.getByTestId("stop").click();
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "cancelled", { timeout: 15_000 });
  expect(existsSync(file("nunca.txt"))).toBe(false);
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
});

test("«Usar un worktree» desbloquea el turno, sin tocar la carpeta original", async () => {
  repositorio(entorno.carpeta);
  writeFileSync(file("sin-confirmar.txt"), "x");
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "slow");
  await expect(ventana.page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });

  await newConversation(ventana.page);
  await expect(ventana.page.getByTestId("title")).toHaveText("Nueva conversación");
  await chooseMode(ventana.page, "aceptar_ediciones");
  await say(ventana.page, "edit nuevo.txt");
  const boton = ventana.page.getByTestId("use-worktree");
  await expect(boton).toBeVisible();
  await boton.hover();
  await expect(ventana.page.getByRole("tooltip")).toContainText("no incluye los cambios sin confirmar");
  await boton.click();

  await idle(ventana.page);
  await expect(ventana.page.getByTestId("transcript")).toContainText("No incluye los cambios sin confirmar");
  await openRoots(ventana.page);
  const ruta = await chips(ventana.page).first().locator("span").first().textContent();
  expect(ruta).toContain(".worktrees");
  expect(existsSync(join(ruta, "nuevo.txt"))).toBe(true);
  expect(existsSync(join(ruta, "base.txt"))).toBe(true);
  expect(existsSync(join(ruta, "sin-confirmar.txt"))).toBe(false);
  expect(existsSync(file("nuevo.txt"))).toBe(false);
  await expect(ventana.page.getByTestId("result-root")).toContainText("nuevo.txt");

  await ventana.page.locator('[data-testid="conversation"][data-turn="running"]').click();
  await ventana.page.getByTestId("stop").click();
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "cancelled", { timeout: 15_000 });
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
});

test("«Añadir carpeta» añade sin tarjeta y las carpetas sobreviven a reiniciar", async () => {
  const fuera = otra("elegida");
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => ({ ...base(port), AF_E2E_ROOT: fuera });
  let ventana = await entorno.open();
  await openConversation(ventana.page);
  await openRoots(ventana.page);
  await ventana.page.getByTestId("add-root").click();
  await expect(chips(ventana.page)).toHaveCount(2);
  await sayDone(ventana.page, `edit ${join(fuera, "x.txt")}`);
  await expect(card(ventana.page)).toBeHidden();
  expect(existsSync(join(fuera, "x.txt"))).toBe(true);
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
  await waitDead(ventana.child.pid);

  ventana = await entorno.open();
  await openRoots(ventana.page);
  await expect(chips(ventana.page)).toHaveCount(2);
  await expect(chips(ventana.page).nth(1)).toContainText(fuera);
  await ventana.page.getByTestId("root-remove").click();
  await expect(chips(ventana.page)).toHaveCount(1);
  await closeEverything(ventana);
});
