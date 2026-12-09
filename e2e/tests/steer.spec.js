// PP-10: enviar ahora durante el turno (*steer*) en la ventana. Con un turno en curso en Codex
// (que lo admite), Ctrl+Enter inyecta el texto en vivo y la respuesta lo incluye, sin pasar por
// la cola; Enter a secas sigue encolando (cola.spec.js cubre eso entero).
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

async function elegir(page, proveedor, modelo = "") {
  if ((await page.getByTestId("agent-picker").getAttribute("aria-expanded")) !== "true") {
    await page.getByTestId("agent-picker").click();
  }
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await page.getByTestId("agent-search").fill(proveedor);
  await page.locator(`[data-testid="model-row"][data-provider="${proveedor}"][data-model="${modelo}"]`).click();
  if (await page.getByTestId("effort").isVisible()) await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

test("Ctrl+Enter inyecta en el turno en curso y la respuesta lo incluye", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await elegir(page, "codex");
  await expect(page.getByTestId("agent-name")).toHaveText("Codex");

  // `demora` dura 3 s en fake-agent: da tiempo a inyectar sin esperar el minuto de `slow`.
  await say(page, "demora");
  await expect(page.getByTestId("transcript")).toContainText("trozo 2", { timeout: 15_000 });

  const input = page.getByTestId("composer-input");
  await input.fill("mejor así");
  // Junto a Encolar está Enviar ahora, y Enter sigue siendo encolar.
  await expect(page.getByTestId("steer-message-button")).toBeVisible();
  await expect(page.getByTestId("queue")).toBeVisible();
  await input.press("Control+Enter");

  await expect(input).toHaveValue("");
  await expect(page.getByTestId("message-user").filter({ hasText: "mejor así" })).toHaveCount(1);
  await expect(page.getByTestId("queued-strip")).toHaveCount(0);
  // La respuesta del turno en curso incluye el steer, antes de cerrar.
  await expect(page.getByTestId("transcript")).toContainText("[steer: mejor así]", { timeout: 30_000 });
});
