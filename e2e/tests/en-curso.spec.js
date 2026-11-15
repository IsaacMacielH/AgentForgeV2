// OC-61: En curso y carpetas de conversaciones en la barra lateral.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("enviar pone la conversación en curso y marcarla la saca", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "hola");

  const turn = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(turn).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });

  const inWork = page.getByTestId("in-work");
  await expect(inWork).toBeVisible();
  await expect(inWork.getByTestId("conversation-row")).toHaveCount(1);
  await expect(inWork.getByTestId("conversation")).toContainText("hola");

  const inWorkRow = inWork.getByTestId("conversation-row");
  await inWorkRow.hover();
  await inWorkRow.getByTestId("mark-done").click();

  await expect(page.getByTestId("in-work")).toHaveCount(0);
  await expect(page.getByTestId("project-toggle")).toBeVisible();
  await expect(page.getByTestId("conversation")).toContainText("hola");
});

test("una conversación se mueve a una carpeta nueva", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "tarea");

  const turn = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(turn).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });

  // Sacarla de En curso para que quede bajo su proyecto
  const inWorkRow = page.getByTestId("in-work").getByTestId("conversation-row");
  await inWorkRow.hover();
  await inWorkRow.getByTestId("mark-done").click();
  await expect(page.getByTestId("in-work")).toHaveCount(0);

  // Mover a carpeta -> Nueva carpeta… -> Revisión
  const row = page.getByTestId("conversation-row");
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await expect(page.getByRole("menu", { name: "Opciones de la conversación" })).toBeVisible();

  await page.getByText("Mover a carpeta").click();
  await page.getByText("Nueva carpeta…").click();

  await expect(page.getByTestId("new-folder-dialog")).toBeVisible();
  const nameInput = page.getByTestId("folder-name");
  await nameInput.fill("Revisión");
  await page.getByTestId("folder-submit").click();
  await expect(page.getByTestId("new-folder-dialog")).toHaveCount(0);

  // Aparece una folder-row con esa conversación dentro
  const folderRow = page.getByTestId("folder-row");
  await expect(folderRow).toBeVisible();
  await expect(folderRow.getByTestId("folder-name-label")).toHaveText("Revisión");
  await expect(folderRow.getByTestId("conversation")).toContainText("tarea");

  // Borrar la carpeta la devuelve al proyecto
  await folderRow.hover();
  await folderRow.getByTestId("folder-delete").click();
  await expect(page.getByTestId("delete-folder-dialog")).toBeVisible();
  await expect(page.getByText("Las conversaciones vuelven al proyecto.")).toBeVisible();
  await page.getByTestId("folder-delete-confirm").click();
  await expect(page.getByTestId("delete-folder-dialog")).toHaveCount(0);

  await expect(page.getByTestId("folder-row")).toHaveCount(0);
  await expect(page.getByTestId("conversation")).toContainText("tarea");
});

test("la sección se puede ocultar", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "activo");

  const turn = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(turn).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });

  await expect(page.getByTestId("in-work")).toBeVisible();

  // Desmarcar «Mostrar En curso» en Opciones de vista
  await page.getByTestId("view-options").click();
  await expect(page.getByRole("menu", { name: "Opciones de vista" })).toBeVisible();
  await page.getByTestId("view-show-in-work").click();
  await page.keyboard.press("Escape");

  // in-work no existe y la conversación sale bajo su proyecto
  await expect(page.getByTestId("in-work")).toHaveCount(0);
  await expect(page.getByTestId("project-toggle")).toBeVisible();
  await expect(page.getByTestId("conversation")).toContainText("activo");
});
