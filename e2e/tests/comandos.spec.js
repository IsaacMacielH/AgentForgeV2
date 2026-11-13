// OC-06: los comandos se crean en Ajustes → Comandos y se eligen con «/» al empezar un mensaje.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, openSettings } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const picker = (page) => page.getByTestId("inline-picker");
const options = (page) => page.getByTestId("inline-option");
const dialog = (page) => page.getByTestId("saved-text-dialog");
const turn = (page) => page.getByTestId("conversation").first();

test("un comando creado en Ajustes se elige con la barra y se envía", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "comandos");
  await expect(page.getByTestId("saved-texts-empty")).toBeVisible();

  await page.getByTestId("saved-text-new").click();
  await expect(dialog(page)).toBeVisible();
  await page.getByTestId("saved-text-name").fill("usa");
  await page.getByTestId("saved-text-body").fill("tool $ARGUMENTS");
  await page.getByTestId("saved-text-save").click();
  await expect(dialog(page)).toHaveCount(0);
  const row = page.getByTestId("saved-text-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("/usa");
  await expect(row).toContainText("Todos los proyectos");
  await page.getByTestId("close-settings").click();

  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("/us");
  await expect(picker(page)).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Comandos" })).toBeVisible();
  await expect(options(page).filter({ hasText: "/usa" })).toHaveCount(1);

  await input.press("Enter");
  await expect(input).toHaveValue("/usa ");
  await expect(picker(page)).toHaveCount(0);
  await expect(input).toBeFocused();
  // El compositor deja el cursor tras el nombre en el siguiente frame: se espera a ese frame antes de teclear,
  // o la primera tecla llegaría antes y el cursor volvería detrás del espacio.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await input.pressSequentially("ya");
  await input.press("Enter");

  // El mensaje guarda lo escrito; la CLI recibe «tool ya», que en fake-agent usa una herramienta.
  await expect(page.getByTestId("message-user")).toHaveText("/usa ya");
  await expect(turn(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });
  await page.getByTestId("worked").click();
  await expect(page.getByTestId("activity")).toContainText("leyó 1");
});

test("sin comandos, la barra es texto", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("/x");
  await expect(input).toHaveValue("/x");
  // Lo que abre el selector es síncrono con cada tecla: un respiro basta para ver que no aparece.
  await page.waitForTimeout(300);
  await expect(picker(page)).toHaveCount(0);
  await expect(input).not.toHaveAttribute("aria-expanded", /.*/);
});

test("un nombre inválido no se guarda", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "comandos");
  await page.getByTestId("saved-text-new").click();
  await page.getByTestId("saved-text-name").fill("Con Mayus");
  await page.getByTestId("saved-text-body").fill("hola");
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("saved-text-name")).toHaveAttribute("aria-invalid", "true");

  await page.getByTestId("saved-text-save").click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("saved-text-row")).toHaveCount(0);
});
