// OC-51: el panel de Git muestra cambios preparados y sin preparar, diff y confirmación.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, startSlowTurn } from "../harness.js";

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
