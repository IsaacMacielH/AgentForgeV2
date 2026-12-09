// PP-05: el selector de / muestra el catálogo del proveedor activo junto a /anthill y a los
// comandos guardados, con su origen al enviar; y en Codex una /errata avisa antes de gastar el turno.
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

/** Con sondeo: cada CLI es fake-agent y su catálogo de comandos llega por initialize o por su protocolo. */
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

/** Crea el comando guardado /compact en Ajustes → Comandos. */
async function crearCompactoGuardado(page) {
  await openSettings(page, "comandos");
  await page.getByTestId("saved-text-new").click();
  await expect(page.getByTestId("saved-text-dialog")).toBeVisible();
  await page.getByTestId("saved-text-name").fill("compact");
  await page.getByTestId("saved-text-description").fill("Mi compact guardado");
  await page.getByTestId("saved-text-body").fill("tool $ARGUMENTS");
  await page.getByTestId("saved-text-save").click();
  await expect(page.getByTestId("saved-text-dialog")).toHaveCount(0);
  await page.getByTestId("close-settings").click();
}

/**
 * Espera a que el sondeo haya traído el /compact de Claude: teclear y borrar rehace las filas
 * con el catálogo ya en memoria, porque el selector no se repinta solo al llegar el sondeo.
 */
async function esperarCompactoDeClaude(page) {
  const input = inputDe(page);
  await expect(picker(page)).toBeVisible();
  await expect.poll(
    async () => {
      await input.pressSequentially("c");
      await input.press("Backspace");
      await page.waitForTimeout(200);
      return options(page).filter({ hasText: "Compact the conversation" }).count();
    },
    { timeout: 30_000 },
  ).toBeGreaterThan(0);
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

test("con Claude, / muestra anthill, el grupo Claude con pista e insignia, y AgentForge debajo", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await crearCompactoGuardado(page);
  await openConversation(page);
  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("/");
  await esperarCompactoDeClaude(page);

  await expect(options(page)).toHaveCount(7);
  await expect(options(page).nth(0)).toContainText("/anthill");
  await expect(picker(page).getByTestId("inline-picker-group").filter({ hasText: "Claude" })).toBeVisible();
  await expect(picker(page).getByTestId("inline-picker-group").filter({ hasText: "AgentForge" })).toBeVisible();

  const compactoClaude = options(page).filter({ hasText: "Compact the conversation" });
  await expect(compactoClaude).toContainText("[instructions]");
  await expect(options(page).filter({ hasText: "/config" })).toContainText("Terminal");

  const textos = await options(page).evaluateAll((filas) => filas.map((fila) => fila.textContent));
  const indiceProveedor = textos.findIndex((texto) => texto.includes("Compact the conversation"));
  const indiceGuardado = textos.findIndex((texto) => texto.includes("Mi compact guardado"));
  expect(indiceProveedor).toBeGreaterThan(0);
  expect(indiceGuardado).toBeGreaterThan(indiceProveedor);

  // /config solo existe en la terminal: al elegirla, la franja ofrece abrirla (una sola barra al elegir).
  await options(page).filter({ hasText: "/config" }).click();
  await expect(input).toHaveValue("/config ");
  await expect(page.getByTestId("command-tui-strip")).toContainText("/config solo funciona en la terminal interactiva");
  await expect(page.getByTestId("command-tui-open")).toBeVisible();
});

test("elegir /compact de AgentForge expande el guardado; el de Claude se envía tal cual", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await crearCompactoGuardado(page);
  await openConversation(page);
  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("/");
  await esperarCompactoDeClaude(page);

  // Primero la fila de AgentForge (segunda de /com): el núcleo expande "tool ya" y fake-agent lee.
  await input.pressSequentially("com");
  await expect(options(page).filter({ hasText: "Mi compact guardado" })).toBeVisible();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(input).toHaveValue("/compact ");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await input.pressSequentially("ya");
  await input.press("Enter");
  await expect(page.getByTestId("message-user")).toHaveText("/compact ya");
  await expect(turno(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });
  await page.getByTestId("worked").click();
  await expect(page.getByTestId("activity")).toContainText("leyó 1");

  // Ahora la fila de Claude: el texto llega sin expandir ("Recibí: /compact ya" en la respuesta).
  await input.click();
  await input.pressSequentially("/com");
  await expect(options(page).filter({ hasText: "Compact the conversation" })).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveValue("/compact ");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await input.pressSequentially("ya");
  await input.press("Enter");
  await expect(page.getByTestId("message-user").last()).toHaveText("/compact ya");
  await expect(page.getByTestId("part-text").last()).toContainText("Recibí: /compact ya", { timeout: 30_000 });
  await expect(turno(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });
});

test("en Codex, una errata avisa y enviar como texto completa el turno elegido", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await openConversation(page);
  await elegirProveedor(page, "codex");
  await expect(page.getByTestId("agent-name")).toHaveText("Codex");

  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("/errata");
  await input.press("Enter");

  const aviso = page.getByTestId("codex-unknown-slash");
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText("Codex no tiene la orden /errata.");
  await expect(page.getByTestId("message-user")).toHaveCount(0);

  await page.getByTestId("codex-unknown-send-text").click();
  await expect(aviso).toHaveCount(0);
  await expect(page.getByTestId("message-user")).toHaveText("/errata");
  await expect(turno(page)).not.toHaveAttribute("data-turn", "running", { timeout: 30_000 });
});
