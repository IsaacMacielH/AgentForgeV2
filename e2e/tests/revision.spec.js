// OC-65: Revisión automática en la interfaz. Desde el resultado del turno se pide una revisión
// a otro agente, y su veredicto se puede consultar, devolver al agente o descartar.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import {
  Entorno,
  chooseMode,
  openConversation,
  say,
} from "../harness.js";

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

function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "1");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

const turn = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const idle = (page) => expect(turn(page)).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });

async function sayDone(page, text) {
  await say(page, text);
  await expect(turn(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await idle(page);
}

test("se pide una revisión y su veredicto vuelve al agente", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);
  await chooseMode(page, "acceso_total");
  await page.getByTestId("full-access-confirm").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "acceso_total");

  await sayDone(page, "edit a.txt");

  await expect(page.getByTestId("turn-result")).toBeVisible();
  const ask = page.getByTestId("review-ask");
  await expect(ask).toBeVisible();
  await ask.click();

  const start = page.getByTestId("review-start");
  await expect(start).toBeVisible();
  await start.click();

  const strip = page.getByTestId("review-strip");
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute("data-state", "lista", { timeout: 30_000 });
  await expect(strip).toContainText("Revisión lista");

  const inWork = page.getByTestId("in-work");
  await expect(inWork).toBeVisible();
  const reviewBtn = inWork.getByTestId("conversation").filter({ hasText: "Revisión ·" });
  await expect(reviewBtn).toBeVisible();
  await expect(page.getByTestId("conversation").filter({ hasText: "Revisión ·" })).toHaveCount(1);

  const sendBtn = page.getByTestId("review-send");
  await expect(sendBtn).toBeVisible();
  await sendBtn.click();

  await expect(page.getByTestId("transcript")).toContainText("ha revisado tus últimos cambios", { timeout: 30_000 });
  await expect(strip).toContainText("Revisión enviada al agente");
});

test("descartar la quita", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();
  await openConversation(page);
  await chooseMode(page, "acceso_total");
  await page.getByTestId("full-access-confirm").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "acceso_total");

  await sayDone(page, "edit a.txt");

  await expect(page.getByTestId("turn-result")).toBeVisible();
  await page.getByTestId("review-ask").click();
  await page.getByTestId("review-start").click();

  const strip = page.getByTestId("review-strip");
  await expect(strip).toBeVisible();

  await page.getByTestId("review-dismiss").click();
  await expect(strip).toBeHidden();
});
