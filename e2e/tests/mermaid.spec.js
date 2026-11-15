// OC-57: diagramas Mermaid en el transcript.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("un bloque mermaid se dibuja", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "diagrama");

  const block = page.locator(".mermaid-block");
  await expect(block.locator("svg")).toBeVisible({ timeout: 20_000 });

  const toggle = block.getByRole("button", { name: "Ver código" });
  await expect(toggle).toBeVisible();
  await toggle.click();

  await expect(block.locator("pre")).toBeVisible();
  await expect(block).toContainText("graph TD");
});

test("un diagrama roto se queda como código", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "diagrama-roto");

  const block = page.locator(".mermaid-block");
  await expect(block.locator("pre")).toBeVisible({ timeout: 20_000 });
  await expect(block).toContainText("esto no es mermaid ((");
  await expect(block).toContainText("No se pudo dibujar el diagrama.");
});
