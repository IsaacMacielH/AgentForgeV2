// OC-30: el lanzador de multi-runs. Se abre desde el selector de agente con lo escrito en el compositor, y
// lanza el mismo encargo a varios agentes, cada uno en su conversación. Con fake-agent en las cuatro CLIs.
// OC-31: los carriles se ven como un grupo en la barra lateral, y su vista los compara para conservar uno.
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

const dialog = (page) => page.getByTestId("multirun-dialog");
const lanes = (page) => page.getByTestId("multirun-lane");

/** Abre el lanzador desde el selector de agente y modelo. */
async function abrirLanzador(page) {
  await page.getByTestId("agent-picker").click();
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await page.getByTestId("open-multirun").click();
  await expect(dialog(page)).toBeVisible();
}

test("el lanzador crea una conversación por agente", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("composer-input").fill("compara esto");
  await abrirLanzador(page);

  await expect(dialog(page)).toHaveAccessibleName("Ejecutar en varios agentes");
  await expect(page.getByTestId("multirun-text")).toHaveValue("compara esto");
  await expect(page.getByTestId("multirun-text")).toBeFocused();
  await expect(lanes(page)).toHaveCount(2);
  // Con dos filas no se quita ninguna.
  await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(0);
  // La carpeta de prueba no tiene Git: no se puede aislar y los agentes comparten carpeta.
  await expect(page.getByTestId("multirun-isolate")).toBeDisabled();
  await expect(page.getByTestId("multirun-isolate")).toHaveAttribute("aria-checked", "false");
  await expect(dialog(page)).toContainText("Necesita Git en todas las carpetas.");
  await expect(page.getByTestId("multirun-isolate-hint")).toHaveText(
    "Los agentes comparten carpeta: trabajarán uno tras otro.",
  );
  await expect(page.getByTestId("multirun-cost")).toHaveText("Se gasta lo de cada agente por separado.");
  await expect(page.getByTestId("multirun-problem")).toHaveCount(0);

  await page.getByTestId("multirun-launch").click();
  await expect(dialog(page)).toHaveCount(0);
  const nuevas = page.getByTestId("conversation").filter({ hasText: "compara esto" });
  await expect(nuevas).toHaveCount(2);
  // Lleva al primer carril, y el compositor ya no tiene el encargo.
  await expect(page.locator('[data-testid="conversation"][aria-current="true"]')).toContainText("compara esto");
  await expect(page.getByTestId("composer-input")).toHaveValue("");
});

test("no se lanza con dos filas iguales", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("composer-input").fill("compara esto");
  await abrirLanzador(page);
  await expect(lanes(page)).toHaveCount(2);

  const primera = await page.getByTestId("multirun-agent-0").getAttribute("data-value");
  await expect(page.getByTestId("multirun-agent-1")).not.toHaveAttribute("data-value", primera);
  await page.getByTestId("multirun-agent-1").click();
  await page.getByTestId(`multirun-agent-1-${primera}`).click();
  await expect(page.getByTestId("multirun-agent-1")).toHaveAttribute("data-value", primera);
  await expect(page.getByTestId("multirun-model-0")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("multirun-model-1")).toHaveAttribute("data-value", "");

  await expect(page.getByTestId("multirun-launch")).toBeDisabled();
  await expect(page.getByTestId("multirun-problem")).toHaveText("Dos filas tienen el mismo agente y el mismo modelo.");
});

test("el buscador abre el lanzador con lo escrito en el compositor", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("composer-input").fill("desde el buscador");
  // Desde el buscador, el texto es el borrador del compositor, que se guarda con un respiro.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some(
          (key) => key.startsWith("af.borrador.") && localStorage.getItem(key) === "desde el buscador",
        ),
      ),
    )
    .toBe(true);

  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill(">varios agentes");
  const comando = page.getByTestId("search-result").filter({ hasText: "Ejecutar en varios agentes" });
  await expect(comando).toHaveCount(1);
  await comando.click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId("multirun-text")).toHaveValue("desde el buscador");
  await expect(lanes(page)).toHaveCount(2);

  // Escape lo cierra sin lanzar nada.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("conversation")).toHaveCount(1);
});

/** Lanza «compara esto» a los dos agentes con los que se abre el lanzador. */
async function lanzarDos(page) {
  await openConversation(page);
  await page.getByTestId("composer-input").fill("compara esto");
  await abrirLanzador(page);
  await expect(lanes(page)).toHaveCount(2);
  await page.getByTestId("multirun-launch").click();
  await expect(dialog(page)).toHaveCount(0);
}

test("los carriles se ven como un grupo", async () => {
  const { page } = await entorno.open();
  await lanzarDos(page);

  const grupo = page.getByTestId("multirun-row");
  await expect(grupo).toHaveCount(1);
  await expect(grupo).toContainText("compara esto");
  await expect(grupo).toContainText("2 agentes");
  // Desplegada, con sus dos carriles debajo.
  await expect(page.getByTestId("multirun-toggle")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("multirun-lane-row")).toHaveCount(2);
  // Las conversaciones de los carriles no salen sueltas: solo queda la de origen.
  await expect(page.getByTestId("conversation-row").filter({ hasText: "compara esto" })).toHaveCount(0);
  await expect(page.getByTestId("conversation-row")).toHaveCount(1);

  // Plegada, los carriles no se ven.
  await page.getByTestId("multirun-toggle").click();
  await expect(page.getByTestId("multirun-toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("multirun-lane-row")).toHaveCount(0);
});

test("la vista compara y conserva", async () => {
  const { page } = await entorno.open();
  await lanzarDos(page);

  await page.getByTestId("multirun-open").click();
  await expect(page.getByTestId("multirun-view")).toBeVisible();
  await expect(page.getByTestId("multirun-open")).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("multirun-brief")).toHaveText("compara esto");
  await expect(page.getByTestId("multirun-isolation")).toHaveText("Carpeta compartida");
  const tarjetas = page.getByTestId("lane-card");
  await expect(tarjetas).toHaveCount(2);
  // Comparten carpeta: trabajan uno tras otro, y al final los dos terminan.
  for (const tarjeta of await tarjetas.all()) {
    await expect(tarjeta.getByTestId("lane-state")).toHaveText("Terminó");
    // Lo último que dijo su agente, aunque su conversación no se haya abierto.
    await expect(tarjeta.getByTestId("lane-text")).toContainText("Turno");
  }

  await tarjetas.first().getByTestId("lane-keep").click();
  const confirmar = page.getByTestId("keep-lane-dialog");
  await expect(confirmar).toContainText("Se archiva el otro carril. Su worktree no se borra.");
  await page.getByTestId("keep-confirm").click();

  await expect(page.getByTestId("multirun-row")).toHaveCount(0);
  await expect(page.getByTestId("multirun-view")).toHaveCount(0);
  await expect(page.getByTestId("conversation").filter({ hasText: "compara esto" })).toHaveCount(1);
  // Se abre la conservada.
  await expect(page.locator('[data-testid="conversation"][aria-current="true"]')).toContainText("compara esto");
});

test("la vista permite fusionar los resultados en una conversación nueva", async () => {
  const { page } = await entorno.open();
  await lanzarDos(page);

  await page.getByTestId("multirun-open").click();
  await expect(page.getByTestId("multirun-view")).toBeVisible();
  const tarjetas = page.getByTestId("lane-card");
  await expect(tarjetas).toHaveCount(2);
  for (const tarjeta of await tarjetas.all()) {
    await expect(tarjeta.getByTestId("lane-state")).toHaveText("Terminó");
  }

  const fuseButton = page.getByTestId("multirun-fuse");
  await expect(fuseButton).toBeEnabled();
  await fuseButton.click();

  const fuseDialog = page.getByTestId("fuse-multirun-dialog");
  await expect(fuseDialog).toBeVisible();
  await expect(fuseDialog).toContainText(
    "Se abre una conversación nueva en la carpeta del proyecto. Recibe lo que respondió cada agente y, si trabajaron en worktrees, puede leerlos.",
  );

  await page.getByTestId("multirun-fuse-run").click();
  await expect(fuseDialog).toHaveCount(0);
  await expect(page.getByTestId("multirun-view")).toHaveCount(0);

  // Se abre una conversación cuyo título empieza por «Fusión:»
  await expect(page.locator('[data-testid="conversation"][aria-current="true"]')).toContainText("Fusión:");
});
