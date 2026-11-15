// OC-69: dictado en el compositor con Whisper local.
import { expect, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

let entorno;

test.beforeEach(() => {
  process.env.AF_E2E_DICTATION_TEXT = "texto dictado";
  entorno = new Entorno();
});

test.afterEach(() => {
  delete process.env.AF_E2E_DICTATION_TEXT;
  entorno.dispose();
});

test("un dictado llega al borrador y no se envia solo", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  const input = page.getByTestId("composer-input");
  const dictate = page.getByTestId("dictate");

  await dictate.click();
  await expect(dictate).toHaveAttribute("aria-label", "Escuchando");

  await dictate.click();
  await expect(input).toHaveValue("texto dictado");
  await expect(page.getByTestId("message-user")).toHaveCount(0);

  await page.getByTestId("send").click();
  await expect(page.getByTestId("message-user")).toHaveCount(1);
  await expect(page.getByTestId("message-user")).toContainText("texto dictado");
});

test("cancelar conserva el borrador", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  const input = page.getByTestId("composer-input");
  await input.fill("hola");

  const dictate = page.getByTestId("dictate");
  await dictate.click();
  await expect(dictate).toHaveAttribute("aria-label", "Escuchando");

  await page.getByTestId("dictate-cancel").click();
  await expect(input).toHaveValue("hola");
  await expect(page.getByTestId("dictation-error")).toHaveCount(0);
});
