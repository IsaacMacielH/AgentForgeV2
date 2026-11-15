// OC-51: el panel de Git muestra cambios preparados y sin preparar, diff y confirmación.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { choose, Entorno, openConversation, openSettings, startSlowTurn } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

function git(dir, ...args) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
}

/** Prepara entorno.carpeta como repositorio con identidad, un commit y un archivo nuevo.txt sin seguir. */
function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "inicial\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
  writeFileSync(join(dir, "nuevo.txt"), "contenido nuevo\n");
}

test("un archivo se prepara, se ve su diff y se confirma", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // nuevo.txt está en «Sin preparar»
  const archivo = page.locator('[data-testid="git-file"]');
  await expect(archivo).toContainText("nuevo.txt");
  await expect(archivo).not.toHaveAttribute("data-staged", "true");

  // git-stage lo pasa a «Preparado»
  await archivo.getByTestId("git-stage").click();
  await expect(archivo).toHaveAttribute("data-staged", "true");

  // pulsar la fila muestra su contenido en el diff
  await archivo.click();
  const diffFile = page.getByTestId("diff-file");
  await expect(diffFile).toBeVisible();
  await expect(diffFile).toContainText("contenido nuevo");

  // escribe añade nuevo en git-message y pulsa git-commit
  const mensaje = page.getByTestId("git-message");
  await mensaje.fill("añade nuevo");
  const confirmar = page.getByTestId("git-commit");
  await expect(confirmar).toBeEnabled();
  await confirmar.click();

  // aparece el aviso con el hash y el panel dice «No hay cambios.»
  await expect(page.getByTestId("toast")).toContainText(/Commit [0-9a-f]{7}/);
  await expect(panel).toContainText("No hay cambios.");
});

test("sin mensaje no se confirma", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // nuevo.txt en «Sin preparar» se pasa a «Preparado»
  const archivo = page.locator('[data-testid="git-file"]');
  await expect(archivo).toContainText("nuevo.txt");
  await archivo.getByTestId("git-stage").click();
  await expect(archivo).toHaveAttribute("data-staged", "true");

  // con algo preparado y el mensaje vacío, git-commit está deshabilitado
  const mensaje = page.getByTestId("git-message");
  await expect(mensaje).toHaveValue("");
  const confirmar = page.getByTestId("git-commit");
  await expect(confirmar).toBeDisabled();
  await expect(confirmar).toHaveAttribute("title", "Escribe el mensaje del commit.");
});

test("con un agente trabajando no se toca", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await startSlowTurn(page, entorno);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // git-stage está deshabilitado y se lee el aviso
  const archivo = page.locator('[data-testid="git-file"]');
  await expect(archivo.getByTestId("git-stage")).toBeDisabled();
  await expect(panel).toContainText("Un agente está trabajando: los cambios se pueden mirar, no tocar.");
});

test("se crea una rama y se vuelve", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  const ramaInicial = (await page.getByTestId("git-branch").textContent()).trim();

  // abre el menú de rama
  await page.getByTestId("git-branch").click();

  // «Nueva rama…»
  await page.getByText("Nueva rama…").click();

  // escribe tarea/x y pulsa crear
  const nuevoCampo = page.getByTestId("git-new-branch");
  await nuevoCampo.fill("tarea/x");
  await page.getByTestId("git-create-branch").click();

  // git-branch muestra tarea/x
  await expect(page.getByTestId("git-branch")).toContainText("tarea/x");

  // por el menú se vuelve a la rama inicial
  await page.getByTestId("git-branch").click();
  await page.getByText(ramaInicial).click();

  await expect(page.getByTestId("git-branch")).toContainText(ramaInicial);
});

test("el historial lista los commits", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // en la pestaña Historial hay al menos un git-commit-row con el asunto del commit inicial
  await page.getByTestId("git-tab-history").click();
  const fila = page.locator('[data-testid="git-commit-row"]').first();
  await expect(fila).toBeVisible();
  await expect(fila).toContainText("inicio");
});

test("un stash guarda y recupera", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // con nuevo.txt sin seguir, «Stashes…», guardar
  await expect(panel).toContainText("nuevo.txt");
  await page.getByTestId("git-branch").click();
  await page.getByText("Stashes…").click();

  const dialogo = page.getByTestId("git-stashes");
  await expect(dialogo).toBeVisible();

  await page.getByTestId("git-stash-push").click();

  // el panel dice «No hay cambios.»
  await expect(panel).toContainText("No hay cambios.");

  // recuperar
  await page.getByTestId("git-stash-pop").click();

  // nuevo.txt vuelve a «Sin preparar»
  const archivo = page.locator('[data-testid="git-file"]');
  await expect(archivo).toContainText("nuevo.txt");
  await expect(archivo).not.toHaveAttribute("data-staged", "true");
});

/** Elige Claude como modelo auxiliar y cierra Ajustes. */
async function chooseClaude(page) {
  await openSettings(page, "proveedores");
  await choose(page, "aux-agent", "claude");
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "claude");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);
}

test("el mensaje se genera con el modelo auxiliar", async () => {
  repositorio(entorno.carpeta);
  writeFileSync(
    join(entorno.carpeta, "nuevo.txt"),
    "contenido\nFAKE-RESPUESTA: añade el archivo de prueba\n",
  );

  const { page } = await entorno.open();
  await chooseClaude(page);
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // preparar nuevo.txt
  const archivo = page.locator('[data-testid="git-file"]');
  await expect(archivo).toContainText("nuevo.txt");
  await archivo.getByTestId("git-stage").click();
  await expect(archivo).toHaveAttribute("data-staged", "true");

  // git-generate está visible y habilitado
  const generate = page.getByTestId("git-generate");
  await expect(generate).toBeVisible();
  await expect(generate).toBeEnabled();

  // pulsa git-generate
  await generate.click();

  // git-message acaba valiendo ese texto
  const mensaje = page.getByTestId("git-message");
  await expect(mensaje).toHaveValue("añade el archivo de prueba");

  // y NO se ha hecho ningún commit (el archivo sigue en «Preparado»)
  await expect(archivo).toHaveAttribute("data-staged", "true");
  await expect(panel).not.toContainText("No hay cambios.");
});

test("sin modelo auxiliar no hay botón de generar", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // preparar nuevo.txt
  const archivo = page.locator('[data-testid="git-file"]');
  await archivo.getByTestId("git-stage").click();
  await expect(archivo).toHaveAttribute("data-staged", "true");

  // sin modelo auxiliar, git-generate no existe
  await expect(page.getByTestId("git-generate")).toHaveCount(0);
});
