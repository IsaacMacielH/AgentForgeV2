// AH-14: el hilo del coordinador, la barra lateral y el hilo de un worker, en la ventana real con fake-agent.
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

/** Pone la conversación en Anthill con el modelo claude:sonnet, como en las pruebas de AH-11 a AH-13. */
async function modoAnthill(page) {
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  // Al marcar la casilla el foco cae en el cuerpo, y el selector solo atiende Escape desde dentro:
  // se cierra con un clic fuera, como haría quien acaba de elegir.
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
}

test("el hilo dice lo que hizo el coordinador y cuántos workers trabajan, y la barra lateral los anida", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await modoAnthill(page);

  // 1. El coordinador añade a uno, que tarda en terminar. 6 s sobran para las comprobaciones de abajo
  //    y no estorban: la prueba espera a que acabe en el paso 5.
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"add","name":"uno","brief":"calla espera 6000"}}]',
  );

  // 2. En el hilo: la llamada con su etiqueta, «Abrir Anthill» y cuántos workers trabajan.
  const hilo = page.getByTestId("transcript");
  await expect(hilo.getByTestId("anthill-call")).toContainText("Añadió a @uno");
  await expect(hilo.getByTestId("open-anthill")).toBeVisible();
  await expect(hilo.getByTestId("open-anthill")).toHaveText("Abrir Anthill");
  await expect(hilo.getByTestId("anthill-running")).toHaveText("1 worker trabajando");
  // Desplegada, la llamada enseña su entrada y su salida como cualquier herramienta.
  await hilo.getByTestId("anthill-call").locator("summary").click();
  await expect(hilo.getByTestId("anthill-call")).toContainText("mcp__agentforge__anthill");
  await expect(hilo.getByTestId("anthill-call")).toContainText('"action":"add"');

  // 3. En la barra lateral, bajo la conversación, la fila «Anthill · uno»; el coordinador lleva el
  //    icono de Anthill. «Ocultar workers» la esconde, y quitarlo la devuelve.
  const fila = page.getByTestId("conversation").filter({ hasText: "Anthill · uno" });
  await expect(fila).toHaveCount(1);
  await expect(fila).toHaveAttribute("data-worker", "true");
  const coordinador = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(coordinador.getByTestId("anthill-mark")).toBeVisible();
  const filas = await page.getByTestId("conversation").evaluateAll((botones) =>
    botones.map((boton) => [boton.getAttribute("aria-current") === "true", boton.textContent ?? ""]),
  );
  expect(filas.findIndex(([, texto]) => texto.includes("Anthill · uno"))).toBe(
    filas.findIndex(([actual]) => actual) + 1,
  );
  const opciones = page.getByTestId("view-options");
  await opciones.click();
  await page.getByTestId("view-filter-workers").click();
  await page.keyboard.press("Escape");
  await expect(fila).toHaveCount(0);
  await opciones.click();
  await page.getByTestId("view-filter-workers").click();
  await page.keyboard.press("Escape");
  await expect(fila).toHaveCount(1);

  // 4. «Abrir Anthill» abre el panel; el de la franja de herramientas sigue siendo otro botón.
  await hilo.getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-panel")).toBeVisible();
  await expect(page.getByTestId("toolbar").getByTestId("open-anthill")).toBeVisible();

  // 5. Su hilo es de solo lectura y lleva su franja con el camino de vuelta.
  await fila.click();
  await expect(page.getByTestId("anthill-worker-thread")).toContainText(
    "Worker @uno del enjambre. Lo lleva su coordinador.",
  );
  await expect(page.getByTestId("composer-input")).toHaveCount(0);
  await page.getByTestId("anthill-worker-coordinator").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await expect(hilo.getByTestId("anthill-call")).toContainText("Añadió a @uno");

  // 6. Al terminar uno, la línea desaparece.
  await expect(hilo.getByTestId("anthill-running")).toHaveCount(0);
  await expect(hilo.getByTestId("open-anthill")).toBeVisible();
});

test("una llamada rechazada se dice y la retirada de un worker lo atenúa en la barra lateral", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await modoAnthill(page);

  // Un worker que se retira, y un nombre que no existe: el segundo no se puede retirar.
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"add","name":"viejo","brief":"calla"}},{"tool":"anthill","arguments":{"action":"kill","name":"viejo"}},{"tool":"anthill","arguments":{"action":"kill","name":"fantasma"}}]',
  );
  const hilo = page.getByTestId("transcript");
  await expect(hilo.getByTestId("anthill-call")).toHaveCount(3);
  await expect(hilo.getByTestId("anthill-call").nth(0)).toContainText("Añadió a @viejo");
  await expect(hilo.getByTestId("anthill-call").nth(1)).toContainText("Retiró a @viejo");
  await expect(hilo.getByTestId("anthill-call").nth(2)).toContainText("Retiró a @fantasma (rechazado)");

  // El retirado sigue en la barra lateral, atenuado.
  const fila = page.getByTestId("conversation").filter({ hasText: "Anthill · viejo" });
  await expect(fila).toHaveAttribute("data-retired", "true");
  await expect(fila).toHaveClass(/opacity-60/);
  await expect(hilo.getByTestId("anthill-running")).toHaveCount(0);
});
