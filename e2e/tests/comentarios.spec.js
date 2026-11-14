// OC-18: el panel de cambios muestra cada archivo con sus números de línea, y una línea se comenta hacia el
// compositor.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { chooseMode, Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

function git(dir, ...args) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
}

/** La carpeta del proyecto, como repositorio Git con un commit. */
function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "1");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

test("una línea del diff se comenta hacia el compositor", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);

  // fake-agent escribe a.txt con Write: con Acceso total no pide permiso.
  await chooseMode(page, "acceso_total");
  await page.getByTestId("full-access-confirm").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "acceso_total");

  // Justo después de enviar, el estado aún puede ser el del turno anterior.
  await say(page, "edit a.txt");
  await expect(current(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  await page.getByTestId("open-diff").click();
  await expect(page.getByTestId("diff-origin")).toHaveText("Último turno");
  const archivo = page.locator('[data-testid="diff-file"][data-path="a.txt"]');
  await expect(archivo).toBeVisible();
  await expect(archivo.getByTestId("diff-file-toggle")).toContainText("a.txt");

  await archivo.getByTestId("diff-line-number").first().click();
  const campo = page.getByTestId("line-comment-input");
  await expect(campo).toBeFocused();
  await expect(page.getByTestId("line-comment-add")).toBeDisabled();
  await campo.fill("revisa esto");
  await page.getByTestId("line-comment-add").click();

  await expect(page.getByTestId("line-comment-input")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("Comentario añadido al mensaje");
  const compositor = page.getByTestId("composer-input");
  await expect(compositor).toHaveValue(/Sobre `a\.txt`/);
  await expect(compositor).toHaveValue(/revisa esto/);
});

// OC-19: el panel de archivos también tiene números de línea que eligen un rango, y el rango se cita o se
// comenta hacia el compositor.

/** Abre el panel de archivos en `notas.md`, de tres líneas. */
async function abrirNotas(page) {
  writeFileSync(join(entorno.carpeta, "notas.md"), "primera\nsegunda\ntercera\n");
  await openConversation(page);
  await page.getByTestId("open-files").click();
  await page.locator('[data-testid="file-entry"][data-name="notas.md"]').click();
  await expect(page.getByTestId("file-line-number")).toHaveCount(3);
}

const numero = (page, n) => page.getByRole("button", { name: `Comentar la línea ${n}`, exact: true });

test("un rango de un archivo se cita en el compositor", async () => {
  const { page } = await entorno.open();
  await abrirNotas(page);

  await numero(page, 1).click();
  await numero(page, 2).click({ modifiers: ["Shift"] });
  await expect(page.locator('[data-testid="file-line"][data-picked="true"]')).toHaveCount(2);
  await page.getByTestId("line-quote").click();

  await expect(page.getByTestId("line-comment")).toHaveCount(0);
  await expect(page.locator('[data-testid="file-line"][data-picked="true"]')).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("Añadido al mensaje");
  await expect(page.getByTestId("composer-input")).toHaveValue("Sobre `notas.md`, líneas 1-2:\n> primera\n> segunda");
});

test("y se comenta", async () => {
  const { page } = await entorno.open();
  await abrirNotas(page);

  await numero(page, 3).click();
  const campo = page.getByTestId("line-comment-input");
  await expect(campo).toBeFocused();
  await campo.fill("cambia esto");
  await page.getByTestId("line-comment-add").click();

  await expect(page.getByTestId("line-comment")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("Añadido al mensaje");
  const compositor = page.getByTestId("composer-input");
  await expect(compositor).toHaveValue(/línea 3/);
  await expect(compositor).toHaveValue(/cambia esto/);
  await expect(compositor).toHaveValue("Sobre `notas.md`, línea 3:\n> tercera\ncambia esto");
});
