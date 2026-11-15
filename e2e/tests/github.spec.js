// OC-79: el tablero de GitHub muestra issues, pull requests, vista previa y envía a borrador.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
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
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
}

/** Prepara entorno.carpeta como repositorio git con un remoto de GitHub. */
function repositorio(dir) {
  git(dir, "init", "-q");
  git(dir, "remote", "add", "origin", "https://github.com/acme/widgets.git");
  writeFileSync(join(dir, "README.md"), "widgets\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

test("el tablero enseña las dos listas y la vista previa", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-github").click();
  const panel = page.getByTestId("github-panel");
  await expect(panel).toBeVisible();

  // El repositorio en la cabecera
  await expect(page.getByTestId("github-repo")).toHaveText("acme/widgets");

  // Pestaña de issues: dos issues (#12 y #13)
  const items = page.getByTestId("github-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("#12");
  await expect(items.nth(0)).toContainText("Issue doce");
  await expect(items.nth(1)).toContainText("#13");
  await expect(items.nth(1)).toContainText("Issue trece");

  // Pestaña de pull requests: dos pull requests (#8 y #9)
  await page.getByTestId("github-tab-pulls").click();
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("#8");
  await expect(items.nth(0)).toContainText("PR ocho");
  await expect(items.nth(1)).toContainText("#9");
  await expect(items.nth(1)).toContainText("PR nueve");

  // Vuelve a issues y elige el 12
  await page.getByTestId("github-tab-issues").click();
  await expect(items).toHaveCount(2);
  await page.locator('[data-testid="github-item"][data-number="12"]').click();

  // Vista previa enseña su cuerpo y sus dos comentarios
  const preview = page.getByTestId("github-preview");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Cuerpo del issue doce");
  await expect(preview).toContainText("2 comentarios");
});

test("un issue va al compositor sin enviarse", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-github").click();
  const panel = page.getByTestId("github-panel");
  await expect(panel).toBeVisible();

  // Elige el issue 12
  await page.locator('[data-testid="github-item"][data-number="12"]').click();
  const preview = page.getByTestId("github-preview");
  await expect(preview).toContainText("Cuerpo del issue doce");

  // Pulsa «Nueva conversación con este issue»
  await page.getByTestId("github-new").click();

  // Comprueba que el campo contiene `<issue-de-github` y el título
  const composer = page.getByTestId("composer-input");
  await expect(composer).toHaveValue(/<issue-de-github/);
  await expect(composer).toHaveValue(/Issue doce/);

  // Comprueba que no hay ningún mensaje enviado
  await expect(page.locator('[data-testid="message-turn"]')).toHaveCount(0);
  const current = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(current).toHaveAttribute("data-turn", "idle");
});
