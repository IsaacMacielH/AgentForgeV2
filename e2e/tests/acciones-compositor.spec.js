// PP-07: las órdenes mapeadas del compositor se ejecutan sin gastar un turno: /model abre el
// selector y aplica el modelo, /rename cambia el título, y en Codex /compact y /review corren
// por RPC (run_provider_action) sin que salte el aviso de orden desconocida.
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

/** Con sondeo: cada CLI es fake-agent y su catálogo de comandos llega por su protocolo. */
function conSondeo() {
  const baseEnv = entorno.env.bind(entorno);
  entorno.env = (port) => {
    const env = baseEnv(port);
    delete env.AF_NO_DISCOVERY;
    return env;
  };
}

const picker = (page) => page.getByTestId("inline-picker");
const options = (page) => page.getByTestId("inline-option");
const inputDe = (page) => page.getByTestId("composer-input");
const turno = (page) => page.getByTestId("conversation").first();

/**
 * Espera a que el sondeo haya traído la fila buscada: teclear y borrar rehace las filas con el
 * catálogo ya en memoria, porque el selector no se repinta solo al llegar el sondeo.
 */
async function esperarOpcion(page, texto) {
  const input = inputDe(page);
  const ultimo = texto.slice(-1);
  await expect.poll(
    async () => {
      await input.press("Backspace");
      await input.pressSequentially(ultimo);
      await page.waitForTimeout(200);
      return options(page).filter({ hasText: texto }).count();
    },
    { timeout: 30_000 },
  ).toBeGreaterThan(0);
  await expect(picker(page)).toBeVisible();
}

async function elegirProveedor(page, proveedor) {
  await page.getByTestId("agent-picker").click();
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await page.getByTestId("agent-search").fill(proveedor);
  await page
    .locator('[data-testid="model-row"][data-provider="' + proveedor + '"][data-model="modelo-falso"]')
    .click();
  if (await page.getByTestId("effort").isVisible().catch(() => false)) await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();
}

test("/model abre el selector de modelos sin crear un turno, y /model opus lo aplica", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await openConversation(page);
  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("/model");
  await esperarOpcion(page, "/model");

  // Enter sobre la fila de control local la ejecuta: se abre el panel, sin turno ni mensaje.
  await input.press("Enter");
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await expect(page.getByTestId("message-user")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toBeHidden();

  // Tecleado con argumento: el envío aplica el modelo exacto y deja el campo vacío.
  await input.click();
  await input.pressSequentially("/model opus");
  await input.press("Enter");
  await expect(page.getByTestId("agent-model")).toContainText("Opus");
  await expect(page.getByTestId("message-user")).toHaveCount(0);
  await expect(input).toHaveValue("");
});

test("/rename Mi hilo cambia el título de la conversación y deja el compositor vacío", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("/rename Mi hilo");
  await input.press("Enter");

  await expect(page.getByTestId("conversation-row").filter({ hasText: "Mi hilo" })).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(page.getByTestId("message-user")).toHaveCount(0);
});

test("en Codex, /compact y /review corren por RPC sin aviso de orden desconocida", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await openConversation(page);
  await elegirProveedor(page, "codex");
  await expect(page.getByTestId("agent-name")).toHaveText("Codex");

  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("hola");
  await input.press("Enter");
  await expect(page.getByTestId("message-user").first()).toHaveText("hola");
  await expect(turno(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });

  // /compact tras el primer turno: la fila RPC se completa con Enter y se ejecuta al enviar.
  await input.click();
  await input.pressSequentially("/compact");
  await esperarOpcion(page, "/compact");
  await input.press("Enter");
  await expect(input).toHaveValue("/compact ");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await input.press("Enter");
  await expect(page.getByTestId("part-text").filter({ hasText: "Contexto compactado" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("codex-unknown-slash")).toHaveCount(0);
  await expect(turno(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });

  await input.click();
  await input.pressSequentially("/review");
  await esperarOpcion(page, "/review");
  await input.press("Enter");
  await expect(input).toHaveValue("/review ");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await input.press("Enter");
  await expect(page.getByTestId("part-text").filter({ hasText: "Revisión simulada: 0 fallos" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("codex-unknown-slash")).toHaveCount(0);
});
