// OC-22: Ajustes → Uso lista cada CLI con sus ventanas de uso, o dice por qué no las tiene.
import { expect as base, test } from "@playwright/test";
import { Entorno, openSettings } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("la sección Uso lista las cuatro CLIs", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "uso");

  const providers = page.getByTestId("usage-provider");
  await expect(providers).toHaveCount(4);
  await expect(providers.filter({ hasText: "Agy" })).toContainText("Agy no informa de sus límites.");

  await page.getByTestId("usage-refresh").click();
  await expect(page.getByTestId("command-error")).toHaveCount(0);
  await expect(providers).toHaveCount(4);
});
