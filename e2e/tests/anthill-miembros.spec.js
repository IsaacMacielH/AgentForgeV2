// AH-12: la pestaña Miembros del panel de Anthill, en la ventana real con fake-agent.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { Entorno, newConversation, openConversation, say } from "../harness.js";

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const capturas = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "docs",
  "plan",
  "anthill",
  "capturas-interfaz",
);

/** Lleva el divisor del lienzo a esa posición con el ratón, como lo llevaría una persona. */
async function sashTo(page, x) {
  const sash = page.getByTestId("panel-resize");
  const caja = await sash.boundingBox();
  await page.mouse.move(caja.x + caja.width / 2, caja.y + 150);
  await page.mouse.down();
  await page.mouse.move(x, caja.y + 150, { steps: 8 });
  await page.mouse.up();
}

/** El panel (o su estado vacío, que ocupa lo mismo) a ese ancho, arrastrando su divisor. */
async function panelA(page, ancho, testId) {
  const ventana = await page.evaluate(() => window.innerWidth);
  await sashTo(page, ventana - ancho - 8);
  let caja = await page.getByTestId(testId).boundingBox();
  if (caja && (caja.width < ancho - 20 || caja.width > ancho + 25)) {
    await sashTo(page, ventana - ancho - 8 + (ancho - caja.width));
    caja = await page.getByTestId(testId).boundingBox();
  }
  return Math.round(caja?.width ?? 0);
}

/** Lo que se sale de su sitio en el panel: desbordes y solapes que una captura enseñaría a la vista. */
async function desbordes(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="anthill-panel"]');
    if (!panel) return ["no hay panel"];
    const rect = panel.getBoundingClientRect();
    const mal = [];
    if (panel.scrollWidth > panel.clientWidth + 1) mal.push("el panel se desborda en horizontal");
    for (const element of panel.querySelectorAll("*")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.right > rect.right + 1 || box.left < rect.left - 1) {
        mal.push(`${element.tagName.toLowerCase()} ${element.className}: fuera del panel`);
      }
    }
    return mal;
  });
}

test("la pestaña Miembros enseña quién trabaja, quién espera y quién se retiró", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Una conversación en Anthill con un modelo de worker. El panel se abre antes de lanzar el
  //    enjambre —y se deja a unos 430 px de ancho—: sus pestañas aparecen cuando el primer add
  //    crea el hormiguero, y así se ve la pestaña actualizarse sola con los eventos, sin recargar
  //    ni pedir nada.
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  // Al marcar la casilla el foco cae en el cuerpo, y el selector solo atiende Escape desde dentro: se
  // cierra con un clic fuera, como haría quien acaba de elegir.
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-empty-state")).toBeVisible();
  const ancho = await panelA(page, 430, "anthill-empty-state");
  console.log(`miembros a ${ancho} px`);

  // Dos workers, rapido primero: su publicación se sirve antes de que empiece el turno largo de
  // lento, que acapara el servicio del núcleo (el pipe atiende una conexión cada vez) y dejaría su
  // llamada esperando hasta el final. Así rapido aparca enseguida y la cabecera se asienta en
  // «1 trabajando · 2 esperando» con lento aún trabajando, un estado que se queda estable decenas
  // de segundos. lento tarda 30 s y no publica; si su turno se agotara antes de la captura, la
  // espera de la cabecera falla y la prueba se entera en vez de guardar una captura tarde.
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"add","name":"rapido","brief":"hola"}},{"tool":"anthill","arguments":{"action":"add","name":"lento","brief":"calla espera 30000"}}]',
  );
  await expect(page.getByTestId("anthill-tabs-miembros")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("anthill-tabs-miembros").click();
  await expect(page.getByTestId("anthill-miembros")).toBeVisible();

  // 2. lento está en «ACTIVOS» con su encargo debajo; rapido pasa a «EN ESPERA» en cuanto publica
  //    y su turno termina. Mientras alguien trabaja, el coordinador no necesita a nadie.
  const lento = page.locator('[data-testid="anthill-member-row"][data-name="lento"]');
  await expect(lento).toBeVisible({ timeout: 30_000 });
  await expect(lento).toHaveAttribute("data-state", "trabajando");
  await expect(lento).toContainText("Trabajando");
  await expect(lento).toContainText("calla espera 30000");
  const rapido = page
    .getByTestId("anthill-section-espera")
    .locator('[data-testid="anthill-member-row"][data-name="rapido"]');
  await expect(rapido).toBeVisible({ timeout: 30_000 });
  await expect(rapido).toHaveAttribute("data-state", "esperando");
  await expect(rapido).toContainText("Espera a que lo nombren");
  await expect(rapido).toContainText("hola");
  const coordinador = page.locator('[data-testid="anthill-member-row"][data-name="coordinator"]');
  await expect(coordinador).toContainText("Coordinador");
  await expect(page.getByTestId("anthill-member-row")).toHaveCount(3);
  await expect(page.getByTestId("anthill-tabs-miembros")).toContainText("Miembros 3");

  // Captura del cierre, en marcha: con lento aún trabajando, justo tras las comprobaciones del
  // paso 2. La primera versión la tomaba más tarde y llegaba con el turno de lento terminado: la
  // cabecera decía «0 trabajando · 3 esperando» y lento ya estaba en «EN ESPERA». Se espera
  // además al reposo de la cabecera: mientras el coordinador cierra su propio turno cuenta
  // «2 trabajando», con él dentro; el reposo con lento en marcha es «1 trabajando · 2 esperando».
  mkdirSync(capturas, { recursive: true });
  await expect(page.getByTestId("anthill-header")).toContainText("1 trabajando · 2 esperando", {
    timeout: 30_000,
  });
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-12-miembros-en-marcha.png") });

  // 3. lento termina sin publicar y nadie trabaja. «Te necesita» exige además que el coordinador
  //    haya leído la cabeza entera (leido_hasta == cabeza): con fake-agent, el coordinador
  //    despertado responde «Despertado.» sin leer el tablero, así que su cursor no avanza solo. La
  //    regla no se toca: un turno del usuario hace que lea el tablero con read_board, y se espera
  //    a que acabe ese turno antes de comprobar «Te necesita».
  await expect(lento).toHaveAttribute("data-state", "esperando", { timeout: 30_000 });
  await expect(page.getByTestId("anthill-section-activos")).toHaveCount(0);
  await say(page, 'orquesta [{"tool":"read_board","arguments":{"since":0,"limit":200}}]');
  await expect(page.getByTestId("transcript")).toContainText("read_board:", { timeout: 30_000 });
  await expect(coordinador).toContainText("Te necesita", { timeout: 30_000 });
  await expect(coordinador).toContainText("Espera tu respuesta en el chat");

  // 4. kill de rapido: desaparece de «EN ESPERA», «RETIRADOS 1» nace plegada y lo enseña al
  //    desplegarla, con su nombre tachado.
  await say(page, 'orquesta [{"tool":"anthill","arguments":{"action":"kill","name":"rapido"}}]');
  await expect(
    page.getByTestId("anthill-section-espera").locator('[data-testid="anthill-member-row"][data-name="rapido"]'),
  ).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("anthill-section-retirados")).toContainText("RETIRADOS 1");
  const retirado = page.locator('[data-testid="anthill-member-row"][data-name="rapido"]');
  await expect(retirado).toHaveCount(0);
  await expect(page.getByTestId("anthill-retired-toggle")).toHaveAttribute("aria-expanded", "false");
  await page.getByTestId("anthill-retired-toggle").click();
  await expect(retirado).toBeVisible();
  await expect(retirado).toHaveAttribute("data-state", "eliminado");
  await expect(retirado).toContainText("Retirado");
  await expect(retirado.getByText("@rapido", { exact: true })).toHaveClass(/line-through/);
  await expect(page.getByTestId("anthill-tabs-miembros")).toContainText("Miembros 2");

  // Captura del cierre, con «RETIRADOS» desplegada (mismo ancho que la de en marcha).
  expect(await desbordes(page)).toEqual([]);
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-12-miembros-retirados.png") });

  // 5. Pulsar la fila de lento abre su conversación, igual que al pulsarla en la barra lateral.
  await lento.click();
  await expect(page.getByTestId("title")).toContainText("Anthill · lento", { timeout: 30_000 });
});

// AH-26: un miembro cuyo turno espera a una conversación de fuera sale en «Activos» como «En cola»,
// con el punto de detenido, y no como «Trabajando».
test("un miembro en cola sale en Activos con su etiqueta, no como Trabajando", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-anthill").click();
  await page.locator('[data-testid="anthill-model"][data-key="claude:sonnet"]').click();
  await expect(page.getByTestId("work-mode")).toHaveAttribute("data-forma", "anthill");
  await page.getByTestId("composer-input").click();
  await expect(page.getByTestId("work-mode-panel")).toBeHidden();
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-empty-state")).toBeVisible();

  // uno trabaja 8 s; mientras, el coordinador le deja un mensaje que recogerá al terminar.
  await say(
    page,
    'orquesta [{"tool":"anthill","arguments":{"action":"add","name":"uno","brief":"calla espera 8000"}}]',
  );
  await expect(page.getByTestId("anthill-tabs-miembros")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("anthill-tabs-miembros").click();
  const uno = page.locator('[data-testid="anthill-member-row"][data-name="uno"]');
  await expect(uno).toHaveAttribute("data-state", "trabajando", { timeout: 30_000 });
  await say(page, 'orquesta [{"tool":"post_message","arguments":{"text":"@uno otra vez"}}]');
  await expect(page.getByTestId("transcript")).toContainText("post_message", { timeout: 30_000 });

  // Una conversación de fuera, en la misma carpeta, entra en la cola tras uno: al terminar este su
  // primer turno, ocupa la carpeta y el segundo turno de uno espera.
  const titulo = await page.getByTestId("title").innerText();
  await newConversation(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await say(page, "slow");
  await page.getByTestId("conversation").filter({ hasText: titulo }).first().click();
  await expect(uno).toHaveAttribute("data-state", "en_cola", { timeout: 30_000 });
  await expect(uno).toContainText("En cola: espera a que se libere su carpeta");
  await expect(uno).not.toContainText("Trabajando");
  await expect(page.getByTestId("anthill-section-activos").locator('[data-testid="anthill-member-row"][data-name="uno"]')).toBeVisible();
  await expect(page.getByTestId("anthill-section-espera")).toHaveCount(0);
});
