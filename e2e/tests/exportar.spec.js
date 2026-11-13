// OC-15: una conversación se guarda como archivo Markdown desde su menú. `AF_E2E_EXPORT` sustituye al
// diálogo de guardar, que Playwright no puede pulsar.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  delete process.env.AF_E2E_EXPORT;
  entorno.dispose();
});

const rows = (page) => page.getByTestId("conversation-row");
const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

test("la conversación se guarda como Markdown", async () => {
  const salida = join(entorno.dir, "salida.md");
  process.env.AF_E2E_EXPORT = salida;
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "hola exportar");
  await expect(current(page)).toContainText("hola exportar");
  await expect(current(page)).toHaveAttribute("data-turn", "idle");

  const row = rows(page).filter({ hasText: "hola exportar" });
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await expect(page.getByRole("menu", { name: "Opciones de la conversación" })).toBeVisible();
  await page.getByTestId("export-conversation").click();

  await expect(page.getByTestId("toast").filter({ hasText: "Conversación guardada en" })).toBeVisible();
  const texto = readFileSync(salida, "utf8");
  expect(texto.startsWith("# ")).toBe(true);
  expect(texto).toContain("## Tú");
  expect(texto).toContain("hola exportar");
});
