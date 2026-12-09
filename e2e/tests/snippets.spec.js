// OC-07: los snippets se crean en Ajustes → Comandos y snippets y se insertan con «#»: al elegirlo, `#nombre`
// se sustituye por su texto en el propio campo.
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

/** Crea en Ajustes un texto del tipo elegido en el `Segmented` y deja Ajustes abierto. */
async function create(page, tipo, nombre, texto) {
  await page.getByTestId(`saved-text-kind-${tipo}`).click();
  await page.getByTestId("saved-text-new").click();
  await expect(dialog(page)).toBeVisible();
  await page.getByTestId("saved-text-name").fill(nombre);
  await page.getByTestId("saved-text-body").fill(texto);
  await page.getByTestId("saved-text-save").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("saved-text-row").filter({ hasText: nombre })).toHaveCount(1);
}

test("un snippet se inserta entero", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "comandos");
  await page.getByTestId("saved-text-kind-snippet").click();
  await expect(page.getByTestId("saved-texts-empty")).toContainText("Todavía no hay snippets");
  await expect(page.getByTestId("saved-text-new")).toHaveText("Nuevo snippet");
  await page.getByTestId("saved-text-new").click();
  await expect(dialog(page)).toContainText("Nuevo snippet");
  await expect(dialog(page)).not.toContainText("$ARGUMENTS");
  await page.getByTestId("saved-text-cancel").click();

  await create(page, "snippet", "firma", "Un saludo, Ana");
  await expect(page.getByTestId("saved-text-row")).toContainText("#firma");
  await page.getByTestId("close-settings").click();

  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("Gracias. #fir");
  await expect(picker(page)).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Snippets" })).toBeVisible();
  await expect(options(page).filter({ hasText: "#firma" })).toHaveCount(1);

  await input.press("Enter");
  await expect(input).toHaveValue("Gracias. Un saludo, Ana ");
  await expect(picker(page)).toHaveCount(0);
  await expect(input).toBeFocused();
});

test("una almohadilla en medio de una palabra no abre nada", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "comandos");
  await create(page, "snippet", "firma", "Un saludo, Ana");
  await page.getByTestId("close-settings").click();

  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("issue#12");
  await expect(input).toHaveValue("issue#12");
  // Lo que abre el selector es síncrono con cada tecla: un respiro basta para ver que no aparece.
  await page.waitForTimeout(300);
  await expect(picker(page)).toHaveCount(0);
  await expect(input).not.toHaveAttribute("aria-expanded", /.*/);
});

test("los comandos siguen funcionando", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "comandos");
  await create(page, "snippet", "firma", "Un saludo, Ana");
  await create(page, "comando", "usa", "tool $ARGUMENTS");
  await page.getByTestId("close-settings").click();

  await openConversation(page);
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("/");
  await expect(page.getByRole("listbox", { name: "Comandos" })).toBeVisible();
  // La primera fila es la fija de anthill (D1); debajo va el comando guardado.
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).nth(0)).toContainText("/anthill");
  await expect(options(page).filter({ hasText: "/usa" })).toHaveCount(1);

  await input.press("Escape");
  await input.fill("");
  await input.pressSequentially("#");
  await expect(page.getByRole("listbox", { name: "Snippets" })).toBeVisible();
  await expect(options(page)).toHaveCount(1);
  await expect(options(page)).toContainText("#firma");
});
