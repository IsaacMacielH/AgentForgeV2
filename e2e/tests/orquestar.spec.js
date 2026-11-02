// Los criterios de H8 (docs/roadmap/h8.md), contra la ventana real, con fake-agent.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { corePid, Entorno, forceKill, say, waitDead } from "../harness.js";

// Orquestar encadena varios turnos, cada uno con su foto de Git: con Git lento, 5 s no bastan.
const expect = base.configure({ timeout: 90_000 });
test.describe.configure({ timeout: 480_000 });

let entorno;

let ventana;

test.beforeEach(() => {
  entorno = new Entorno();
  const open = entorno.open.bind(entorno);
  entorno.open = async (...args) => {
    ventana = await open(...args);
    return ventana;
  };
});

test.afterEach(async ({}, info) => {
  // Si falla, qué se veía: la ventana por CDP no deja instantánea en el informe.
  if (info.status !== info.expectedStatus && ventana) {
    await ventana.page.screenshot({ path: info.outputPath("ventana.png") }).catch(() => {});
    const texto = await ventana.page.locator("body").innerText().catch(() => "");
    writeFileSync(info.outputPath("ventana.txt"), texto);
  }
  ventana = undefined;
  entorno.dispose();
});

const orquesta = (...calls) => `orquesta ${JSON.stringify(calls)}`;
const delegate = (prompt, agent, extra = {}) => ({
  tool: "delegate_task",
  arguments: { prompt, agent, ...extra },
});
const card = (page) => page.getByTestId("delegation");
const workers = (page) => page.locator('[data-testid="conversation"][data-worker="true"]');

/** Una conversación en Orquestar. */
async function orquestador(page) {
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-orquestar").click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "orquestar");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
}

function repositorio(carpeta) {
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: carpeta });
  git("init", "-q");
  writeFileSync(join(carpeta, "base.txt"), "1");
  git("add", "-A");
  git("commit", "-qm", "inicio");
}

test("Orquestar delega: el worker cuelga de su orquestador, pide permiso con su nombre y su resultado separa hechos de lo declarado", async () => {
  const { page } = await entorno.open();
  await orquestador(page);
  // Las CLIs que pueden trabajar se eligen aquí.
  await page.getByTestId("work-mode").click();
  await expect(page.getByTestId("worker-option")).toHaveCount(4);
  await page.locator('[data-testid="worker-option"][data-agent="agy"]').click();
  await expect(page.locator('[data-testid="worker-option"][data-agent="agy"]')).not.toBeChecked();
  await expect(page.locator('[data-testid="worker-option"][data-agent="claude"]')).toBeChecked();
  await page.keyboard.press("Escape");

  await say(page, orquesta(delegate("edit hecho.txt", "claude", { title: "Escribe hecho" })));
  await expect(card(page)).toBeVisible();
  await expect(workers(page)).toHaveCount(1);
  await expect(workers(page)).toContainText("Escribe hecho");

  // En Preguntar, el worker pregunta: llega al Inbox con su nombre.
  const peticion = page.locator('[data-testid="inbox-item"][data-kind="approval"]');
  await expect(peticion).toContainText("Worker · Escribe hecho");
  await page.getByTestId("inbox-allow").click();

  await expect(card(page)).toHaveAttribute("data-state", "terminada");
  await expect(page.getByTestId("delegation-facts")).toContainText("hecho.txt");
  await expect(page.getByTestId("delegation-declared")).toContainText("Hecho: edit hecho.txt");
  await expect(page.getByTestId("transcript")).toContainText("Despertado.");
  expect(existsSync(join(entorno.carpeta, "hecho.txt"))).toBe(true);
  // El fin de un worker no llena el Inbox: lo recibe su orquestador.
  await expect(page.locator('[data-testid="inbox-item"][data-kind="done"]')).toHaveCount(0);

  // Su hilo es de solo lectura, y lleva de vuelta al orquestador.
  await page.getByTestId("delegation-open").click();
  await expect(page.getByTestId("worker-thread")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toHaveCount(0);
  await expect(page.getByTestId("transcript")).toContainText("Encargo: edit hecho.txt");
  await page.getByTestId("worker-orchestrator").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await expect(card(page)).toBeVisible();
});

test("dos workers escriben a la vez en dos worktrees y otro espera por la carpeta", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await orquestador(page);
  await page.getByTestId("mode-select").selectOption("aceptar_ediciones");
  await say(
    page,
    orquesta(
      delegate("espera 15000 edit a.txt", "claude", { worktree: true }),
      delegate("espera 15000 edit b.txt", "claude", { worktree: true }),
      delegate("espera 15000 edit c.txt", "claude"),
      delegate("edit d.txt", "claude"),
    ),
  );
  await expect(card(page)).toHaveCount(4);
  await expect(workers(page)).toHaveCount(4);
  // Los dos worktrees escriben a la vez.
  await expect(card(page).nth(0)).toHaveAttribute("data-state", "en_curso");
  await expect(card(page).nth(1)).toHaveAttribute("data-state", "en_curso");
  await expect(card(page).nth(0)).toHaveAttribute("data-state", "en_curso", { timeout: 1_000 });
  // La cuarta espera mientras la tercera escribe en la misma carpeta.
  await expect(card(page).nth(2)).toHaveAttribute("data-state", "en_curso");
  await expect(card(page).nth(3)).toHaveAttribute("data-state", "en_cola", { timeout: 1_000 });
  await expect(card(page).nth(0)).toContainText("Worktree:");
  // Con Git lento en Windows, la última puede tardar: lo que se comprueba es que acaben todas.
  await expect(page.locator('[data-testid="delegation"][data-state="terminada"]')).toHaveCount(4, {
    timeout: 240_000,
  });
  for (const [index, file] of ["a.txt", "b.txt", "c.txt", "d.txt"].entries()) {
    await expect(page.getByTestId("delegation-facts").nth(index)).toContainText(`Git: ${file} añadido`);
  }
  expect(existsSync(join(entorno.carpeta, "a.txt"))).toBe(false);
  expect(existsSync(join(entorno.carpeta, "c.txt"))).toBe(true);
});

test("cerrar el núcleo a mitad no pierde el despertar", async () => {
  const { page } = await entorno.open();
  await orquestador(page);
  await say(page, orquesta(delegate("espera 4000 hola", "codex")));
  await expect(card(page)).toHaveAttribute("data-state", "en_curso");
  const pid = await corePid(page);
  forceKill(pid);
  await waitDead(pid);
  await expect(page.getByTestId("core-lost")).toBeVisible();
  await page.getByTestId("restart-core").click();
  await expect(page.getByTestId("connection")).not.toHaveAttribute("data-core-pid", String(pid));
  await expect(card(page)).toHaveAttribute("data-state", "terminada");
  await expect(page.getByTestId("delegation-declared")).toContainText("Hecho: espera 4000 hola");
  await expect(page.getByTestId("transcript")).toContainText("Despertado.");
});

test("un worker se detiene desde su hilo, y no puede delegar", async () => {
  const { page } = await entorno.open();
  await orquestador(page);
  await say(page, orquesta(delegate("delega slow", "claude")));
  await expect(workers(page)).toHaveCount(1);
  await workers(page).click();
  await expect(page.getByTestId("worker-thread")).toBeVisible();
  await expect(page.getByTestId("transcript")).toContainText("trozo");
  await page.getByTestId("worker-stop").click();
  await expect(page.getByTestId("worker-stop")).toHaveCount(0);
  await page.getByTestId("worker-orchestrator").click();
  await expect(card(page)).toHaveAttribute("data-state", "cancelada");
  await expect(page.getByTestId("delegation-declared")).toContainText(
    "delegar: herramienta desconocida (error: true)",
  );
  await expect(card(page)).toHaveCount(1);
});
