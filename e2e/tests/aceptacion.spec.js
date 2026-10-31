// Los criterios de H1 (docs/roadmap/h1.md), contra la ventana y el núcleo reales.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  corePid,
  Entorno,
  expectNoProcesses,
  forceKill,
  isAlive,
  lastTick,
  ours,
  requestClose,
  sessionPid,
  startTicker,
  target,
  waitDead,
} from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

/** Cierra sin sesiones activas: se apaga todo sin preguntar. */
async function closeEverything(ventana) {
  await expect(ventana.page.getByTestId("session").first()).not.toHaveAttribute(
    "data-session-state",
    "running",
    { timeout: 15_000 },
  );
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
}

test("cerrar y reabrir conserva la sesión, sin huérfanos", async () => {
  const primera = await entorno.open();
  const nucleo = await corePid(primera.page);
  const agente = await startTicker(primera.page);
  const antes = await lastTick(primera.page);

  requestClose(primera.child.pid);
  await expect(primera.page.getByTestId("close-dialog")).toBeVisible();
  await primera.page.getByTestId("close-keep").click();
  await waitDead(primera.child.pid);
  expect(isAlive(nucleo), "el núcleo sigue").toBe(true);
  expect(isAlive(agente), "fake-agent sigue").toBe(true);

  const segunda = await entorno.open();
  expect(await corePid(segunda.page), "mismo núcleo").toBe(nucleo);
  await expect(segunda.page.getByTestId("session")).toHaveCount(1);
  expect(await sessionPid(segunda.page), "misma sesión").toBe(agente);
  await expect
    .poll(() => lastTick(segunda.page), { timeout: 15_000 })
    .toBeGreaterThan(antes);
  await expect(segunda.page.getByTestId("output")).toContainText("tick 1");
  // La salida sigue el final.
  await expect
    .poll(() =>
      segunda.page
        .getByTestId("output")
        .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
    )
    .toBeLessThan(40);

  await segunda.page.getByTestId("stop-all").click();
  await waitDead(agente);
  await closeEverything(segunda);
  expect(isAlive(nucleo)).toBe(false);
});

test("el diálogo puede detenerlo todo y cancelar no cierra", async () => {
  const ventana = await entorno.open();
  const nucleo = await corePid(ventana.page);
  const agente = await startTicker(ventana.page);

  requestClose(ventana.child.pid);
  await ventana.page.getByRole("button", { name: "Cancelar" }).click();
  await expect(ventana.page.getByTestId("close-dialog")).toBeHidden();
  expect(isAlive(ventana.child.pid)).toBe(true);

  requestClose(ventana.child.pid);
  await ventana.page.getByTestId("close-stop").click();
  await waitDead(nucleo);
  await waitDead(agente);
  await expectNoProcesses(entorno.dir);
});

test("recordar la elección: la segunda vez no pregunta", async () => {
  const primera = await entorno.open();
  const agente = await startTicker(primera.page);
  requestClose(primera.child.pid);
  await primera.page.getByTestId("remember").check();
  await primera.page.getByTestId("close-keep").click();
  await waitDead(primera.child.pid);

  const segunda = await entorno.open();
  await expect(segunda.page.getByTestId("forget-close")).toBeVisible();
  requestClose(segunda.child.pid);
  await waitDead(segunda.child.pid);
  expect(isAlive(agente), "la elección recordada mantiene la sesión").toBe(true);

  const tercera = await entorno.open();
  await tercera.page.getByTestId("forget-close").click();
  await expect(tercera.page.getByTestId("forget-close")).toBeHidden();
  requestClose(tercera.child.pid);
  await expect(tercera.page.getByTestId("close-dialog")).toBeVisible();
  await tercera.page.getByTestId("close-stop").click();
  await expectNoProcesses(entorno.dir);
});

test("matar la ventana no afecta al núcleo", async () => {
  const primera = await entorno.open();
  const nucleo = await corePid(primera.page);
  const agente = await startTicker(primera.page);

  forceKill(primera.child.pid);
  await waitDead(primera.child.pid);
  await new Promise((done) => setTimeout(done, 1000));
  expect(isAlive(nucleo)).toBe(true);
  expect(isAlive(agente)).toBe(true);

  const segunda = await entorno.open();
  expect(await corePid(segunda.page)).toBe(nucleo);
  expect(await sessionPid(segunda.page)).toBe(agente);
  await segunda.page.getByTestId("stop-all").click();
  await waitDead(agente);
  await closeEverything(segunda);
});

test("matar el núcleo se detecta con un error claro y se puede volver a arrancar", async () => {
  const ventana = await entorno.open();
  const nucleo = await corePid(ventana.page);
  const agente = await startTicker(ventana.page);

  forceKill(nucleo);
  const aviso = ventana.page.getByTestId("core-lost");
  await expect(aviso).toBeVisible({ timeout: 10_000 });
  await expect(aviso).toContainText("El núcleo se cerró");
  await expect(aviso).toContainText("se perdió la conexión con el núcleo");
  await expect(ventana.page.getByTestId("start")).toBeDisabled();
  await expect(ventana.page.getByTestId("session").first()).toContainText("Interrumpida");
  await waitDead(agente);

  await ventana.page.getByTestId("restart-core").click();
  await expect(aviso).toBeHidden({ timeout: 20_000 });
  const nuevo = await corePid(ventana.page);
  expect(nuevo).not.toBe(nucleo);
  const sesion = ventana.page.getByTestId("session").first();
  await expect(sesion).toHaveAttribute("data-session-state", "interrupted");
  await expect(sesion).toContainText("Interrumpida");
  await expect(ventana.page.getByTestId("output")).toContainText("tick 1");

  await closeEverything(ventana);
});

test("un binario sin la feature e2e no abre el puerto de CDP", async () => {
  const port = 39222;
  const child = spawn(join(target(), "af-app-plain.exe"), [], {
    env: entorno.env(port),
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  // Con el núcleo arrancado, la ventana ya pasó por la inicialización de la WebView.
  await expect
    .poll(() => ours(entorno.dir).some((entry) => entry.startsWith("af-core-host.exe")), { timeout: 20_000 })
    .toBe(true);
  await new Promise((done) => setTimeout(done, 3000));
  const abierto = await fetch(`http://127.0.0.1:${port}/json/version`).then(
    () => true,
    () => false,
  );
  expect(abierto).toBe(false);
  requestClose(child.pid);
  await expectNoProcesses(entorno.dir);
});
