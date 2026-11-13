// OC-04: «@» en el compositor ofrece los archivos de las carpetas de la conversación y elegir uno inserta su ruta.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
  mkdirSync(join(entorno.carpeta, "src"), { recursive: true });
  writeFileSync(join(entorno.carpeta, "notas.md"), "# notas\n");
  writeFileSync(join(entorno.carpeta, "src", "indice.ts"), "export {};\n");
});

test.afterEach(() => {
  entorno.dispose();
});

const picker = (page) => page.getByTestId("inline-picker");
const options = (page) => page.getByTestId("inline-option");

test("la arroba ofrece los archivos y Enter inserta la ruta", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("mira @ind");

  await expect(picker(page)).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Archivos" })).toBeVisible();
  const option = options(page).filter({ hasText: "indice.ts" });
  await expect(option).toHaveCount(1);
  await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
  // El foco sigue en el campo, que señala la lista y su fila activa.
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await expect(input).toHaveAttribute("aria-activedescendant", (await options(page).first().getAttribute("id")) ?? "");

  await input.press("Enter");
  await expect(input).toHaveValue("mira @src/indice.ts ");
  await expect(picker(page)).toHaveCount(0);
  await expect(input).toBeFocused();
  // Enter eligió: no envió el mensaje.
  await expect(page.getByTestId("send")).toBeEnabled();
});

test("Escape cierra sin tocar el texto", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("@no");
  await expect(picker(page)).toBeVisible();

  await input.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(input).toHaveValue("@no");
  await expect(input).toBeFocused();
  await expect(input).not.toHaveAttribute("aria-expanded", /.*/);
});

test("un correo no abre nada", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("yo@ejemplo.com");
  await expect(input).toHaveValue("yo@ejemplo.com");
  // Lo que abre el selector es síncrono con cada tecla: un respiro basta para ver que no aparece.
  await page.waitForTimeout(300);
  await expect(picker(page)).toHaveCount(0);
});
