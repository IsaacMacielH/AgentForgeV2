// OC-80: el panel de Git publica la rama actual, trae sin fusionar y abre una pull request con gh.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

function git(dir, ...args) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });
}

/** Prepara un remoto desnudo y un repositorio git con commit inicial sobre main. */
function prepararRepositorio(dir, bareDir) {
  mkdirSync(bareDir, { recursive: true });
  git(bareDir, "init", "--bare", "-q");

  git(dir, "init", "-b", "main", "-q");
  git(dir, "remote", "add", "origin", bareDir.replaceAll("\\", "/"));
  writeFileSync(join(dir, "README.md"), "inicial\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

test("publicar rama, traer sin cambios, abrir pull request y evitar duplicados", async () => {
  const bareDir = join(entorno.dir, "github.com", "acme", "widgets.git");
  prepararRepositorio(entorno.carpeta, bareDir);

  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // 1. Publicar la rama en origin
  const pushBtn = page.getByTestId("git-push");
  await expect(pushBtn).toBeEnabled();
  await pushBtn.click();

  const pushDialog = page.getByTestId("git-push-dialog");
  await expect(pushDialog).toBeVisible();
  await expect(pushDialog).toContainText("origin");
  await expect(pushDialog).toContainText("main");
  await expect(pushDialog).toContainText(
    "Se enviará la rama main a origin. No se puede deshacer desde aquí.",
  );

  const pushConfirm = page.getByTestId("git-push-confirm");
  await pushConfirm.click();

  // Aviso con el resultado y diálogo cerrado
  await expect(
    page.getByTestId("toast").filter({ hasText: "Rama publicada en origin." }),
  ).toBeVisible();
  await expect(pushDialog).not.toBeVisible();

  // La rama existe en el remoto desnudo
  const branches = execFileSync("git", ["branch", "--list"], {
    cwd: bareDir,
    encoding: "utf8",
  });
  expect(branches).toContain("main");

  // 2. Publicar dos veces seguidas no duplica la rama
  await pushBtn.click();
  await expect(pushDialog).toBeVisible();
  await pushConfirm.click();
  await expect(
    page.getByTestId("toast").filter({ hasText: "Rama publicada en origin." }),
  ).toBeVisible();
  await expect(pushDialog).not.toBeVisible();

  const branchesRepetido = execFileSync("git", ["branch", "--list"], {
    cwd: bareDir,
    encoding: "utf8",
  });
  const lineasMain = branchesRepetido
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l === "main" || l === "* main");
  expect(lineasMain.length).toBe(1);

  // 3. Traer sin cambios
  const pullBtn = page.getByTestId("git-pull");
  await expect(pullBtn).toBeEnabled();
  await pullBtn.click();

  const pullDialog = page.getByTestId("git-pull-dialog");
  await expect(pullDialog).toBeVisible();
  await expect(pullDialog).toContainText("origin");
  await expect(pullDialog).toContainText("main");
  await expect(pullDialog).toContainText("Traerá los cambios de origin sin fusionar.");

  const pullConfirm = page.getByTestId("git-pull-confirm");
  await pullConfirm.click();

  await expect(
    page.getByTestId("toast").filter({ hasText: "Cambios traídos de origin." }),
  ).toBeVisible();
  await expect(pullDialog).not.toBeVisible();

  // 4. Abrir pull request con gh
  const prBtn = page.getByTestId("git-pr");
  await expect(prBtn).toBeEnabled();
  await prBtn.click();

  const prDialog = page.getByTestId("git-pr-dialog");
  await expect(prDialog).toBeVisible();
  await expect(prDialog).toContainText("origin");

  const titleInput = page.getByTestId("git-pr-title");
  await titleInput.fill("Mi primera pull request");

  const baseInput = page.getByTestId("git-pr-base");
  await baseInput.fill("master");

  const prConfirm = page.getByTestId("git-pr-confirm");
  await prConfirm.click();

  // El aviso muestra la URL devuelta por fake-gh y el diálogo se cierra
  await expect(
    page.getByTestId("toast").filter({ hasText: "https://github.com/acme/widgets/pull/1" }),
  ).toBeVisible();
  await expect(prDialog).not.toBeVisible();
});

test("con cambios sin confirmar los botones quedan deshabilitados", async () => {
  const bareDir = join(entorno.dir, "github.com", "acme", "widgets.git");
  prepararRepositorio(entorno.carpeta, bareDir);

  // Crea un archivo nuevo sin preparar
  writeFileSync(join(entorno.carpeta, "nuevo.txt"), "modificado\n");

  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-git").click();
  const panel = page.getByTestId("git-panel");
  await expect(panel).toBeVisible();

  // Con cambios sin confirmar, los tres botones están deshabilitados
  await expect(page.getByTestId("git-pull")).toBeDisabled();
  await expect(page.getByTestId("git-push")).toBeDisabled();
  await expect(page.getByTestId("git-pr")).toBeDisabled();
});
