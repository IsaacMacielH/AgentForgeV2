// OC-48: tareas programadas en la ventana real.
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

test("una tarea se crea y se lanza a mano", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-scheduled").click();
  await expect(page.getByText("Tareas programadas")).toBeVisible();

  await page.getByTestId("scheduled-new").click();
  await expect(page.getByTestId("scheduled-dialog")).toBeVisible();

  await page.getByTestId("scheduled-name").fill("Resumen");
  await page.getByTestId("scheduled-text").fill("hola programada");

  // El horario predeterminado es Cada día a las 09:00
  await page.getByTestId("scheduled-save").click();
  await expect(page.getByTestId("scheduled-dialog")).toHaveCount(0);

  const task = page.getByTestId("scheduled-task");
  await expect(task).toBeVisible();
  await expect(task).toContainText("Resumen");
  await expect(task).toContainText("Todos los días a las 09:00");
  await expect(task).toContainText("Próxima:");

  await task.getByTestId("scheduled-run").click();

  const openLink = task.getByTestId("scheduled-open");
  await expect(openLink).toBeVisible({ timeout: 15_000 });
  await openLink.click();

  await expect(page.getByTestId("transcript")).toContainText("hola programada", {
    timeout: 15_000,
  });
});

test("un horario mal escrito no se guarda", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-scheduled").click();
  await page.getByTestId("scheduled-new").click();
  await expect(page.getByTestId("scheduled-dialog")).toBeVisible();

  await page.getByTestId("scheduled-name").fill("Resumen");
  await page.getByTestId("scheduled-text").fill("hola programada");

  await page.getByTestId("scheduled-kind").getByText("Cron").click();
  await page.getByTestId("scheduled-cron").fill("0 9 * *");

  await page.getByTestId("scheduled-save").click();

  await expect(page.getByTestId("scheduled-error")).toBeVisible();
  await expect(page.getByTestId("scheduled-dialog")).toBeVisible();
});

test("Acceso total no se ofrece", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("open-scheduled").click();
  await page.getByTestId("scheduled-new").click();
  await expect(page.getByTestId("scheduled-dialog")).toBeVisible();

  await page.getByTestId("scheduled-mode").click();
  await expect(page.getByTestId("scheduled-mode-preguntar")).toBeVisible();
  await expect(page.getByTestId("scheduled-mode-acceso_total")).toHaveCount(0);
  await page.keyboard.press("Escape");
});
