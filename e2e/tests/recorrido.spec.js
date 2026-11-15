// OC-72: el panel de recorrido enseña las paradas con sus fragmentos y avisa si queda desactualizado.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { choose, chooseMode, Entorno, openConversation, openSettings, say } from "../harness.js";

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

function repositorio(dir) {
  git(dir, "init", "-q");
  writeFileSync(join(dir, "base.txt"), "inicial\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "inicio");
}

test("el recorrido se genera, muestra paradas y fragmentos, y avisa cuando el diff cambia", async () => {
  repositorio(entorno.carpeta);
  const { page } = await entorno.open();

  // Elige Claude como modelo auxiliar y cierra Ajustes
  await openSettings(page, "proveedores");
  await choose(page, "aux-agent", "claude");
  await expect(page.getByTestId("aux-agent")).toHaveAttribute("data-value", "claude");
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  // Abre la conversación y fija modo acceso_total para que edit no pida confirmación manual
  await openConversation(page);
  await chooseMode(page, "acceso_total");
  await page.getByTestId("full-access-confirm").click();
  await expect(page.getByTestId("mode-select")).toHaveAttribute("data-value", "acceso_total");

  // Envía edit a.txt y espera al final del turno
  await say(page, "edit a.txt");
  await expect(current(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  // Abre «Recorrido»
  await page.getByTestId("open-walkthrough").click();
  await expect(page.getByTestId("walkthrough-panel")).toBeVisible();
  await expect(page.getByTestId("walkthrough-empty")).toBeVisible();

  // Pulsa «Generar»
  await page.getByTestId("walkthrough-generate").click();

  // Comprueba una parada con su fragmento
  const stop = page.getByTestId("walkthrough-stop").first();
  await expect(stop).toBeVisible();
  const fragment = page.getByTestId("walkthrough-fragment").first();
  await expect(fragment).toBeVisible();

  // Después edita b.txt y espera al final del turno
  await say(page, "edit b.txt");
  await expect(current(page))
    .not.toHaveAttribute("data-turn", "idle", { timeout: 3_000 })
    .catch(() => {});
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  // El panel lee el guardado y avisa walkthrough-stale
  const stale = page.getByTestId("walkthrough-stale");
  await expect(stale).toBeVisible();
  await expect(stale).toContainText("Los cambios han cambiado desde que se generó.");
});
