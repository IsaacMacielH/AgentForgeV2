// Los criterios de H8 (docs/roadmap/h8.md), contra la ventana real, con fake-agent.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { Entorno, corePid, forceKill, newConversation, say, waitDead } from "../harness.js";

// Orquestar encadena varios turnos, cada uno con su foto de Git: con Git lento, 5 s no bastan.
const expect = base.configure({ timeout: 90_000 });
test.describe.configure({ timeout: 480_000 });

let entorno;

const capturas = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "roadmap", "h10-capturas");
async function captura(page, nombre) {
  mkdirSync(capturas, { recursive: true });
  await page.screenshot({ path: join(capturas, `h10-19-${nombre}.png`) });
}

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
  await newConversation(page);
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
  // Quién trabaja se elige aquí: de entrada, un rol «General» por CLI.
  await page.getByTestId("work-mode").click();
  await expect(page.getByTestId("team-role")).toHaveCount(4);
  await expect(page.getByTestId("work-mode")).toContainText("Orquestar · 4 roles");
  const rolToggle = (id) => page.locator(`[data-testid="team-role"][data-role="${id}"] [data-testid="team-role-toggle"]`);
  await rolToggle("general-agy").click();
  await expect(rolToggle("general-agy")).not.toBeChecked();
  await expect(rolToggle("general-claude")).toBeChecked();
  await expect(page.getByTestId("work-mode")).toContainText("Orquestar · 3 roles");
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

test("H10-19: un rol se crea en Ajustes, el equipo limita sus modelos y una conversación nueva hereda el equipo", async () => {
  // Con sondeo: los modelos de Codex se leen de su CLI falsa.
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => {
    const env = base(port);
    delete env.AF_NO_DISCOVERY;
    return env;
  };
  const { page } = await entorno.open();
  await orquestador(page);
  const fila = (id) => page.locator(`[data-testid="team-role"][data-role="${id}"]`);

  // Desde el equipo se va a Ajustes → Roles, y se crea uno.
  await page.getByTestId("work-mode").click();
  await page.getByTestId("edit-roles").click();
  await expect(page.getByTestId("roles-settings")).toBeVisible();
  await expect(page.getByTestId("role-row")).toHaveCount(4);
  await page.getByTestId("role-new").click();
  await page.getByTestId("role-name").fill("QA");
  await page.getByTestId("role-description").fill("Revisa y prueba");
  await page.getByTestId("role-agent").selectOption("codex");
  await page.getByTestId("role-permissions").selectOption("solo_lectura");
  await page.locator('[data-testid="role-model"][data-model="otro-falso"]').click();
  await page.getByTestId("role-instructions").fill("No cambies código");
  await page.getByTestId("role-editor").scrollIntoViewIfNeeded();
  await captura(page, "editor-rol");
  await page.getByTestId("role-save").click();
  await expect(page.getByTestId("role-editor")).toHaveCount(0);
  const qa = page.locator('[data-testid="role-row"]', { hasText: "QA" });
  await expect(qa.getByTestId("role-models")).toContainText("Otro falso · Solo lectura");
  await page.getByTestId("roles-settings").scrollIntoViewIfNeeded();
  await captura(page, "roles");
  // Un nombre repetido no se guarda y lo dice.
  await page.getByTestId("role-new").click();
  await page.getByTestId("role-name").fill("qa");
  await page.getByTestId("role-save").click();
  await expect(page.getByTestId("role-editor")).toContainText("ya hay un rol que se llama qa");
  await page.getByTestId("role-cancel").click();
  await page.getByTestId("close-settings").click();

  // En el equipo: el rol nuevo entra encendido, y los modelos de Codex se limitan aquí.
  await page.getByTestId("work-mode").click();
  await expect(page.getByTestId("team-role")).toHaveCount(5);
  await expect(page.getByTestId("work-mode")).toContainText("Orquestar · 5 roles");
  await expect(fila("general-codex").getByTestId("team-role-models")).toContainText("Cualquier modelo");
  await fila("general-codex").getByTestId("team-role-models").click();
  await fila("general-codex").locator('[data-testid="team-model"][data-model="modelo-falso"]').click();
  await expect(fila("general-codex").getByTestId("team-role-models")).toContainText("Modelo falso");
  await captura(page, "equipo");
  await page.keyboard.press("Escape");

  await say(page, orquesta({ tool: "delegate_task", arguments: { prompt: "hola", role: "General · Codex", model: "otro-falso" } }));
  await expect(page.getByTestId("transcript")).toContainText("otro-falso no es un modelo permitido para este rol");
  await expect(page.getByTestId("send")).toBeVisible();
  await say(page, orquesta({ tool: "delegate_task", arguments: { prompt: "hola", role: "QA" } }));
  await expect(page.getByTestId("delegation-role")).toHaveText("QA");
  await expect(card(page)).toHaveAttribute("data-state", "terminada");
  await expect(workers(page)).toHaveAttribute("title", /Worker · QA/);
  await captura(page, "delegacion");

  // Otra conversación del mismo proyecto empieza con ese equipo.
  await orquestador(page);
  await page.getByTestId("work-mode").click();
  await expect(fila("general-codex").getByTestId("team-role-models")).toContainText("Modelo falso");
});
