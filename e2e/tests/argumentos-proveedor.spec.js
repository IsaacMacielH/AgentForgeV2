// PP-12: los argumentos extra se guardan desde Ajustes (globales en Proveedores, de proyecto en
// Proyectos), el núcleo rechaza un flag reservado enseñando su mensaje tal cual, y un turno los
// lleva en su argv (fake-agent repite su línea de comandos con la palabra «args»).
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, openSettings, say } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const cerrarAjustes = async (page) => {
  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);
};

test("los globales se guardan, un reservado se rechaza en rojo y el turno los lleva", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openSettings(page, "proveedores");
  await expect(page.getByTestId("provider-args-agy-note")).toContainText("Agy no admite");
  await expect(page.getByTestId("provider-args-openference-note")).toContainText(
    "Openference se configura con sus controles propios",
  );

  const campo = page.getByTestId("provider-args-claude-input");
  await campo.fill("--fallback-model haiku");
  await page.getByTestId("provider-args-claude-save").click();
  await expect(page.getByTestId("provider-args-claude-save")).toHaveCount(0, { timeout: 15_000 });

  await campo.fill("--dangerously-skip-permissions");
  await page.getByTestId("provider-args-claude-save").click();
  await expect(page.getByTestId("provider-args-claude-error")).toContainText(
    "El argumento --dangerously-skip-permissions lo gestiona AgentForge para mantener el protocolo y los permisos.",
    { timeout: 15_000 },
  );

  await campo.fill("--fallback-model haiku");
  await page.getByTestId("provider-args-claude-save").click();
  await expect(page.getByTestId("provider-args-claude-save")).toHaveCount(0, { timeout: 15_000 });
  await cerrarAjustes(page);

  await say(page, "args");
  await expect(page.getByTestId("part-text").last()).toContainText("--fallback-model haiku", {
    timeout: 30_000,
  });
});

test("los de proyecto se guardan en Ajustes → Proyectos y el turno los lleva", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openSettings(page, "proyectos");
  await expect(page.getByTestId("project-provider-args")).toBeVisible();
  await page.getByTestId("project-provider-args-claude-input").fill("--ejemplo-proyecto uno");
  await page.getByTestId("project-provider-args-claude-save").click();
  await expect(page.getByTestId("project-provider-args-claude-save")).toHaveCount(0, {
    timeout: 15_000,
  });
  await cerrarAjustes(page);

  await say(page, "args");
  await expect(page.getByTestId("part-text").last()).toContainText("--ejemplo-proyecto uno", {
    timeout: 30_000,
  });
});