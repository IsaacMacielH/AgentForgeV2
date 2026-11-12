// Los criterios de H1 y H2 (docs/roadmap/), contra la ventana y el núcleo reales, con fake-agent.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  clickClosing,
  agentPids,
  corePid,
  Entorno,
  expectNoProcesses,
  forceKill,
  isAlive,
  openConversation,
  ours,
  requestClose,
  say,
  startSlowTurn,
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

const turn = (page) => page.getByTestId("conversation").first();
const transcript = (page) => page.getByTestId("transcript");
const idle = (page) => expect(turn(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });

/** Cierra sin nada en curso: se apaga todo sin preguntar. */
async function closeEverything(ventana) {
  await idle(ventana.page);
  requestClose(ventana.child.pid);
  await expectNoProcesses(entorno.dir);
}

test("cerrar y reabrir conserva el turno en curso, sin huérfanos", async () => {
  const primera = await entorno.open();
  const nucleo = await corePid(primera.page);
  await openConversation(primera.page);
  const agente = await startSlowTurn(primera.page, entorno);

  requestClose(primera.child.pid);
  await expect(primera.page.getByTestId("close-dialog")).toBeVisible();
  await clickClosing(primera.page.getByTestId("close-keep"));
  await waitDead(primera.child.pid);
  expect(isAlive(nucleo), "el núcleo sigue").toBe(true);
  expect(isAlive(agente), "Claude sigue").toBe(true);

  const segunda = await entorno.open();
  expect(await corePid(segunda.page), "mismo núcleo").toBe(nucleo);
  await expect(turn(segunda.page), "abre la conversación").toHaveAttribute("data-turn", "running");
  expect(agentPids(entorno), "mismo proceso").toEqual([agente]);
  await expect(transcript(segunda.page)).toContainText("trozo 1");
  const antes = (await transcript(segunda.page).textContent()).length;
  await expect
    .poll(async () => (await transcript(segunda.page).textContent()).length, { timeout: 15_000 })
    .toBeGreaterThan(antes);

  await segunda.page.getByTestId("stop").click();
  await waitDead(agente);
  await closeEverything(segunda);
  expect(isAlive(nucleo)).toBe(false);
});

test("un turno termina con la ventana cerrada y se encuentra al volver", async () => {
  const primera = await entorno.open();
  await openConversation(primera.page);
  await say(primera.page, "stream 200");
  // El turno debe seguir en marcha al pedir el cierre: si acaba antes, la ventana se cierra sin preguntar.
  await expect(transcript(primera.page)).toContainText("Paso 1");
  requestClose(primera.child.pid);
  await clickClosing(primera.page.getByTestId("close-keep"));
  await waitDead(primera.child.pid);
  await expect.poll(() => agentPids(entorno), { timeout: 30_000 }).toEqual([]);

  const segunda = await entorno.open();
  await expect(turn(segunda.page)).toHaveAttribute("data-turn", "idle");
  await expect(transcript(segunda.page)).toContainText("Paso 200");
  await closeEverything(segunda);
});

test("el diálogo puede detenerlo todo y cancelar no cierra", async () => {
  const ventana = await entorno.open();
  const nucleo = await corePid(ventana.page);
  await openConversation(ventana.page);
  const agente = await startSlowTurn(ventana.page, entorno);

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
  await openConversation(primera.page);
  const agente = await startSlowTurn(primera.page, entorno);
  requestClose(primera.child.pid);
  await primera.page.getByTestId("remember").check();
  await clickClosing(primera.page.getByTestId("close-keep"));
  await waitDead(primera.child.pid);

  const segunda = await entorno.open();
  await expect(segunda.page.getByTestId("forget-close")).toBeVisible();
  requestClose(segunda.child.pid);
  await waitDead(segunda.child.pid);
  expect(isAlive(agente), "la elección recordada mantiene el turno").toBe(true);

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
  await openConversation(primera.page);
  const agente = await startSlowTurn(primera.page, entorno);

  forceKill(primera.child.pid);
  await waitDead(primera.child.pid);
  await new Promise((done) => setTimeout(done, 1000));
  expect(isAlive(nucleo)).toBe(true);
  expect(isAlive(agente)).toBe(true);

  const segunda = await entorno.open();
  expect(await corePid(segunda.page)).toBe(nucleo);
  await segunda.page.getByTestId("stop").click();
  await waitDead(agente);
  await closeEverything(segunda);
});

test("matar el núcleo a mitad de un turno da un error claro y la conversación sigue", async () => {
  const ventana = await entorno.open();
  const nucleo = await corePid(ventana.page);
  await openConversation(ventana.page);
  const agente = await startSlowTurn(ventana.page, entorno);

  forceKill(nucleo);
  const aviso = ventana.page.getByTestId("core-lost");
  await expect(aviso).toBeVisible({ timeout: 10_000 });
  await expect(aviso).toContainText("El núcleo se cerró");
  await expect(aviso).toContainText("se perdió la conexión con el núcleo");
  await expect(ventana.page.getByTestId("composer-input")).toBeDisabled();
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "interrupted");
  await waitDead(agente);

  await ventana.page.getByTestId("restart-core").click();
  await expect(aviso).toBeHidden({ timeout: 20_000 });
  expect(await corePid(ventana.page)).not.toBe(nucleo);
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "interrupted");
  await expect(ventana.page.getByTestId("turn-problem")).toContainText("Claude retoma");
  await expect(ventana.page.getByTestId("notice")).toContainText("Interrumpido al cerrarse el núcleo");
  await expect(transcript(ventana.page)).toContainText("trozo 1");

  await say(ventana.page, "sigo");
  await expect(transcript(ventana.page)).toContainText("Turno 2. Recibí: sigo", { timeout: 15_000 });
  await expect(ventana.page.getByTestId("turn-problem")).toBeHidden();
  await closeEverything(ventana);
});

test("una conversación de varios turnos con memoria", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "primero");
  await expect(transcript(ventana.page)).toContainText("Turno 1. Recibí: primero");
  await expect(ventana.page.getByTestId("title")).toHaveText("primero");
  await idle(ventana.page);

  // Mayús+Enter salta de línea; Enter envía.
  const input = ventana.page.getByTestId("composer-input");
  await input.fill("uno");
  await input.press("Shift+Enter");
  await input.pressSequentially("dos");
  expect(await input.inputValue()).toBe("uno\ndos");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(transcript(ventana.page)).toContainText("Turno 2. ");
  await expect(ventana.page.getByTestId("message-user")).toHaveCount(2);
  await closeEverything(ventana);
});

test("la herramienta se pliega y se despliega, y una denegación se ve siempre", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "usa una tool");
  // Al terminar el turno, su actividad se pliega bajo «Trabajó durante…» (inventory.md, 7).
  await idle(ventana.page);
  const trabajo = ventana.page.getByTestId("worked");
  await expect(trabajo).toContainText(/^Trabajó durante \d+ s$/);
  await expect(ventana.page.getByTestId("activity")).toHaveCount(0);
  await trabajo.click();
  const actividad = ventana.page.getByTestId("activity");
  await expect(actividad).toContainText("leyó 1");
  await expect(ventana.page.getByTestId("activity-detail")).toHaveCount(0);
  await actividad.click();
  await expect(ventana.page.getByTestId("activity-detail")).toContainText("Read: notas.md");
  await ventana.page.getByTestId("tool").locator("summary").click();
  await expect(ventana.page.getByTestId("tool")).toContainText("contenido de notas");
  await idle(ventana.page);

  await say(ventana.page, "denied");
  await expect(ventana.page.getByTestId("denied")).toContainText("Sin permiso: Write: a.txt");
  await closeEverything(ventana);
});

test("cancelar conserva lo que llegó y se puede seguir", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  const agente = await startSlowTurn(ventana.page, entorno);
  await ventana.page.getByTestId("stop").click();
  await waitDead(agente);
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "cancelled");
  await expect(ventana.page.getByTestId("notice")).toContainText("Cancelado");
  await expect(transcript(ventana.page)).toContainText("trozo 1");
  await say(ventana.page, "sigo");
  await expect(transcript(ventana.page)).toContainText("Turno 2. Recibí: sigo");
  await closeEverything(ventana);
});

test("si Claude pide iniciar sesión, se dice cómo, y un fallo no bloquea", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, "auth-error");
  await expect(ventana.page.getByTestId("turn-problem")).toContainText("claude auth login");
  await expect(turn(ventana.page)).toHaveAttribute("data-turn", "failed");
  await say(ventana.page, "otra vez");
  await expect(transcript(ventana.page)).toContainText("Recibí: otra vez");
  await closeEverything(ventana);
});

test("se puede seleccionar texto entre mensajes, y el HTML del modelo es solo texto", async () => {
  const ventana = await entorno.open();
  await openConversation(ventana.page);
  await say(ventana.page, 'hola <img src=x onerror="window.__xss=1">');
  await expect(transcript(ventana.page)).toContainText("Turno 1. Recibí:");
  await idle(ventana.page);
  await say(ventana.page, "adios");
  await expect(transcript(ventana.page)).toContainText("Turno 2. Recibí: adios");
  await idle(ventana.page);
  expect(await transcript(ventana.page).locator("img").count()).toBe(0);
  expect(await ventana.page.evaluate(() => window.__xss)).toBeUndefined();

  const first = await ventana.page.getByTestId("message-user").first().boundingBox();
  const last = await ventana.page.getByTestId("part-text").last().boundingBox();
  await ventana.page.mouse.move(first.x + first.width - 6, first.y + first.height / 2);
  await ventana.page.mouse.down();
  await ventana.page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, { steps: 8 });
  await ventana.page.mouse.up();
  const selected = await ventana.page.evaluate(() => window.getSelection().toString());
  expect(selected).toContain("Turno 1");
  expect(selected).toContain("adios");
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
    .poll(() => ours(entorno.dir).some((entry) => entry.startsWith("af-core-host.exe")), {
      timeout: 20_000,
    })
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
