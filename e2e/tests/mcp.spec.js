// OC-43: servidores MCP del usuario en Ajustes.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, openSettings, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("un servidor local se da de alta y se apaga", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "mcp");
  await expect(page.getByTestId("mcp-empty")).toBeVisible();

  await page.getByTestId("mcp-new").click();
  await expect(page.getByTestId("mcp-dialog")).toBeVisible();
  await page.getByTestId("mcp-name").fill("notas");
  await page.getByTestId("mcp-command").fill("node servidor.js");
  await page.getByTestId("mcp-pairs").fill("CLAVE=abc");
  await page.getByTestId("mcp-save").click();

  await expect(page.getByTestId("mcp-dialog")).toHaveCount(0);
  const row = page.getByTestId("mcp-server");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("notas");
  await expect(row).toContainText("Claude, Codex y OpenCode");

  const toggle = row.getByRole("switch");
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();

  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await openSettings(page, "mcp");
  const rowAfter = page.getByTestId("mcp-server");
  await expect(rowAfter).toHaveCount(1);
  await expect(rowAfter.getByRole("switch")).not.toBeChecked();
});

test("un nombre reservado o una dirección mala no se guardan", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "mcp");

  await page.getByTestId("mcp-new").click();
  await expect(page.getByTestId("mcp-dialog")).toBeVisible();

  // Nombre reservado
  await page.getByTestId("mcp-name").fill("agentforge");
  await page.getByTestId("mcp-command").fill("node servidor.js");
  await page.getByTestId("mcp-save").click();
  await expect(page.getByTestId("mcp-error")).toBeVisible();
  await expect(page.getByTestId("mcp-error")).toContainText("reservado");
  await expect(page.getByTestId("mcp-dialog")).toBeVisible();

  // En Remoto, dirección mala
  await page.getByTestId("mcp-kind-remoto").click();
  await page.getByTestId("mcp-name").fill("remoto");
  await page.getByTestId("mcp-url").fill("ftp://x");
  await page.getByTestId("mcp-save").click();
  await expect(page.getByTestId("mcp-error")).toBeVisible();
  await expect(page.getByTestId("mcp-error")).toContainText("http:// o https://");
  await expect(page.getByTestId("mcp-dialog")).toBeVisible();
});

test("el servidor llega al agente", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "mcp");

  await page.getByTestId("mcp-new").click();
  await page.getByTestId("mcp-name").fill("notas");
  await page.getByTestId("mcp-command").fill("node servidor.js");
  await page.getByTestId("mcp-pairs").fill("CLAVE=abc");
  await page.getByTestId("mcp-save").click();
  await expect(page.getByTestId("mcp-dialog")).toHaveCount(0);
  await page.getByTestId("close-settings").click();

  await openConversation(page);
  await say(page, "mcp");
  await expect(page.getByTestId("transcript")).toContainText("notas");
});
