// OC-37: el diálogo «Nuevo worktree» y los worktrees bajo su proyecto en la barra lateral, contra la ventana real,
// con fake-agent y Git de verdad.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { chooseMode, Entorno, openConversation, say } from "../harness.js";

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

function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "1");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
/** La sección del proyecto de la prueba en la barra lateral. */
const proyecto = (page) => page.locator("section").filter({ has: page.getByTestId("project-toggle") });

/** Abre el diálogo «Nuevo worktree» desde la fila del proyecto. */
async function openDialog(page) {
  await page.getByTestId("project-toggle").first().hover();
  await page.getByTestId("new-worktree").click();
  await expect(page.getByTestId("worktree-branch")).toBeVisible();
}

/** Crea un worktree sobre una rama nueva y espera a su fila. */
async function createWorktree(page, rama) {
  await openDialog(page);
  await page.getByTestId("worktree-branch").fill(rama);
  await expect(page.getByTestId("worktree-create")).toBeEnabled();
  await page.getByTestId("worktree-create").click();
  await expect(page.getByTestId("new-worktree-dialog")).toHaveCount(0);
  const row = proyecto(page).getByTestId("worktree-row").filter({ hasText: rama });
  await expect(row).toBeVisible();
  return row;
}

test("un worktree se crea desde el proyecto", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  const row = await createWorktree(page, "tarea/uno");
  await expect(row.getByTestId("worktree-branch-name")).toHaveText("tarea/uno");
  // Se abre su conversación, que cuelga del worktree.
  await expect(row.locator('[data-testid="conversation"][aria-current="true"]')).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  expect(existsSync(`${entorno.carpeta}.worktrees\\tarea-uno`)).toBe(true);
  // No sale también como un proyecto suelto.
  await expect(page.getByTestId("project-toggle")).toHaveCount(1);
});

test("un nombre inválido no deja crear", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  await openDialog(page);
  await page.getByTestId("worktree-branch").fill("mal nombre");
  await expect(page.getByTestId("worktree-create")).toBeDisabled();
  await expect(page.getByTestId("new-worktree-dialog")).toContainText("mal nombre no vale como nombre de rama.");
});

test("quitar un worktree con cambios pide confirmación", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);
  const row = await createWorktree(page, "tarea/dos");
  await expect(row.locator('[data-testid="conversation"][aria-current="true"]')).toBeVisible();

  // fake-agent escribe a.txt con Write: con Acceso total no pide permiso.
  await chooseMode(page, "acceso_total");
  await page.getByTestId("full-access-confirm").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "acceso_total");
  // Justo después de enviar, el estado aún puede ser el del turno anterior.
  await say(page, "edit a.txt");
  await expect(current(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await expect(current(page)).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });
  expect(existsSync(`${entorno.carpeta}.worktrees\\tarea-dos\\a.txt`)).toBe(true);

  await row.getByTestId("worktree-toggle").hover();
  await row.getByTestId("worktree-options").click();
  await page.getByTestId("worktree-remove").click();
  const dialog = page.getByTestId("worktree-remove-dialog");
  await expect(dialog).toContainText("Se borra la carpeta del worktree. Su rama y sus conversaciones (archivadas) se conservan.");
  await page.getByTestId("worktree-remove-confirm").click();

  await expect(dialog).toContainText("Tiene cambios sin confirmar que se perderán.");
  await expect(page.getByTestId("worktree-remove-confirm")).toHaveCount(0);
  await page.getByTestId("worktree-remove-force").click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("worktree-row")).toHaveCount(0);
  expect(existsSync(`${entorno.carpeta}.worktrees\\tarea-dos`)).toBe(false);
});
