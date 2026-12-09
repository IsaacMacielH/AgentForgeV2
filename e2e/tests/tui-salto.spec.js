// PP-08: elegir /config abre la TUI de la conversación con la orden preparada en su cabecera, y
// pulsar «Escribir en terminal» la deja escrita sin ejecutarla: solo el Enter de la persona la corre.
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
const pantalla = (page, id) => page.evaluate((terminal) => window.__afTerminalText(terminal), id);

async function terminalId(page) {
  const element = page.getByTestId("terminal").first();
  await expect(element).toBeVisible();
  return element.getAttribute("data-terminal");
}

/**
 * Espera a que el sondeo haya traído el /config de Claude: teclear y borrar rehace las filas
 * con el catálogo ya en memoria, porque el selector no se repinta solo al llegar el sondeo.
 */
async function esperarConfig(page) {
  const input = inputDe(page);
  await expect(picker(page)).toBeVisible();
  await expect
    .poll(
      async () => {
        await input.pressSequentially("c");
        await input.press("Backspace");
        await page.waitForTimeout(200);
        return options(page).filter({ hasText: "/config" }).count();
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
}

test("elegir /config abre la TUI con la orden preparada y la escribe sin Enter", async () => {
  conSondeo();
  const { page } = await entorno.open();
  await openConversation(page);
  const input = inputDe(page);
  await input.click();
  await input.pressSequentially("/");
  await esperarConfig(page);

  await options(page).filter({ hasText: "/config" }).click();
  await expect(input).toHaveValue("/config ");
  await expect(page.getByTestId("command-tui-strip")).toContainText("/config solo funciona en la terminal interactiva");

  await page.getByTestId("command-tui-open").click();

  const franja = page.getByTestId("tui-suggested-command");
  await expect(franja).toBeVisible();
  await expect(franja).toContainText("Orden preparada:");
  await expect(franja).toContainText("/config");
  await expect(input).toHaveValue("");

  const id = await terminalId(page);
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain("<ready>");

  await page.getByTestId("tui-suggested-write").click();
  await expect(franja).toHaveCount(0);
  // Queda escrita, no ejecutada: si algo hubiera pulsado Enter, el eco ya estaría.
  await page.waitForTimeout(800);
  await expect.poll(() => pantalla(page, id)).not.toContain("<echo:/config>");

  // El Enter de la persona sí la corre, y eso prueba que el texto ya estaba en la terminal.
  await page.keyboard.press("Enter");
  await expect.poll(() => pantalla(page, id), { timeout: 15_000 }).toContain("<echo:/config>");
});