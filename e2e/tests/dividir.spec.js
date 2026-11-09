// H10-18: «Dividir» una conversación de la barra lateral: dos o más chats a la vez.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { Entorno, expectNoProcesses, openConversation, requestClose, say, waitDead } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const capturas = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "roadmap", "h10-capturas");
/** Con CAPTURAS=1 guarda las imágenes que pide la ficha de H10-18. */
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(capturas, { recursive: true });
  await page.screenshot({ path: join(capturas, `h10-18-${nombre}.png`) });
}

const rows = (page) => page.getByTestId("conversation-row");
const rowOf = (page, title) => rows(page).filter({ hasText: title });
const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');
const panes = (page) => page.getByTestId("chat-pane");
const paneOf = (page, title) => panes(page).filter({ has: page.getByTestId("pane-title").filter({ hasText: title }) });

async function conversationDone(page, text) {
  await say(page, text);
  await expect(current(page)).toContainText(text);
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

/** Tres conversaciones del mismo proyecto, «uno», «dos» y «tres», y la actual es «tres». */
async function three(page) {
  await openConversation(page);
  await conversationDone(page, "uno");
  for (const title of ["dos", "tres"]) {
    await page.getByRole("heading", { name: "proyecto" }).hover();
    await page.getByTestId("project-new").click();
    // Hasta que la nueva es la actual, el cuadro de escribir sería el de la anterior.
    await expect(current(page)).toContainText("Nueva conversación");
    await conversationDone(page, title);
  }
}

async function divide(page, title, direction) {
  const row = rowOf(page, title);
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await page.getByTestId("conversation-split-submenu").hover();
  await page.getByTestId(`conversation-split-${direction}`).click();
}

test("dividir a la derecha pone la elegida junto a la que ves, cada una con su chat", async () => {
  const { page } = await entorno.open();
  await three(page);
  await expect(panes(page)).toHaveCount(0);

  await divide(page, "uno", "right");
  await expect(panes(page)).toHaveCount(2);
  // Cada panel lleva su transcripción, y el enfocado es la que acabas de elegir.
  await expect(paneOf(page, "tres")).toContainText("Recibí: tres");
  await expect(paneOf(page, "uno")).toContainText("Recibí: uno");
  await expect(paneOf(page, "uno")).toHaveAttribute("data-focused", "true");
  await expect(paneOf(page, "tres")).toHaveAttribute("data-focused", "false");
  await expect(current(page)).toContainText("uno");
  // En columnas: uno junto al otro.
  const a = await paneOf(page, "tres").boundingBox();
  const b = await paneOf(page, "uno").boundingBox();
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(b.x).toBeGreaterThan(a.x + a.width - 2);
  await capturar(page, "dividida");
});

test("dividir hacia abajo las apila", async () => {
  const { page } = await entorno.open();
  await three(page);
  await divide(page, "dos", "down");
  await expect(panes(page)).toHaveCount(2);
  const a = await paneOf(page, "tres").boundingBox();
  const b = await paneOf(page, "dos").boundingBox();
  expect(Math.abs(a.x - b.x)).toBeLessThan(2);
  expect(b.y).toBeGreaterThan(a.y + a.height - 2);
});

test("la que miras no se puede dividir consigo misma", async () => {
  const { page } = await entorno.open();
  await three(page);
  const row = rowOf(page, "tres");
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await page.getByTestId("conversation-split-submenu").hover();
  await expect(page.getByTestId("conversation-split-right")).toBeDisabled();
  await expect(page.getByTestId("conversation-split-down")).toBeDisabled();
});

test("escribir en un panel manda el mensaje a su conversación, y enfocarlo cambia la activa", async () => {
  const { page } = await entorno.open();
  await three(page);
  await divide(page, "uno", "right");
  // El foco está en «uno»; se escribe en «tres» pulsando en su cuadro.
  await paneOf(page, "tres").getByTestId("composer-input").click();
  await expect(paneOf(page, "tres")).toHaveAttribute("data-focused", "true");
  await expect(current(page)).toContainText("tres");
  await paneOf(page, "tres").getByTestId("composer-input").fill("para tres");
  await paneOf(page, "tres").getByTestId("composer-input").press("Enter");
  await expect(paneOf(page, "tres")).toContainText("Recibí: para tres", { timeout: 20_000 });
  await expect(paneOf(page, "uno")).not.toContainText("para tres");
});

test("con la división abierta, elegir otra en la barra lateral la pone en el panel enfocado", async () => {
  const { page } = await entorno.open();
  await three(page);
  await divide(page, "uno", "right");
  await expect(paneOf(page, "uno")).toHaveAttribute("data-focused", "true");
  await rowOf(page, "dos").getByTestId("conversation").click();
  await expect(panes(page)).toHaveCount(2);
  await expect(paneOf(page, "dos")).toHaveAttribute("data-focused", "true");
  await expect(paneOf(page, "uno")).toHaveCount(0);
  await expect(paneOf(page, "tres")).toBeVisible();

  // Una que ya se ve no se repite: se enfoca su panel.
  await rowOf(page, "tres").getByTestId("conversation").click();
  await expect(panes(page)).toHaveCount(2);
  await expect(paneOf(page, "tres")).toHaveAttribute("data-focused", "true");
});

test("tres paneles: dividir otra vez parte el enfocado", async () => {
  const { page } = await entorno.open();
  await three(page);
  await divide(page, "uno", "right");
  await divide(page, "dos", "down");
  await expect(panes(page)).toHaveCount(3);
  const dos = await paneOf(page, "dos").boundingBox();
  const uno = await paneOf(page, "uno").boundingBox();
  // «dos» parte el panel de «uno»: debajo de él, en su misma columna.
  expect(Math.abs(dos.x - uno.x)).toBeLessThan(2);
  expect(dos.y).toBeGreaterThan(uno.y + uno.height - 2);
});

test("quitar un panel con su × deja el resto, y con uno solo vuelve el chat de siempre", async () => {
  const { page } = await entorno.open();
  await three(page);
  await divide(page, "uno", "right");
  await expect(panes(page)).toHaveCount(2);
  await paneOf(page, "tres").getByTestId("pane-close").click();
  await expect(page.getByTestId("chat-split")).toHaveCount(0);
  await expect(panes(page)).toHaveCount(0);
  await expect(current(page)).toContainText("uno");
  await expect(page.getByTestId("transcript")).toContainText("Recibí: uno");
});

test("eliminar una conversación que se ve en un panel cierra ese panel", async () => {
  const { page } = await entorno.open();
  await three(page);
  await divide(page, "uno", "right");
  await expect(panes(page)).toHaveCount(2);
  // «tres» no está enfocada y está en un panel: se elimina desde su menú.
  const row = rowOf(page, "tres");
  await row.hover();
  await row.getByTestId("conversation-options").click();
  await page.getByTestId("conversation-delete-menu-item").click();
  await page.getByTestId("delete-confirm").click();
  await expect(page.getByTestId("chat-split")).toHaveCount(0);
  await expect(current(page)).toContainText("uno");
});

test("la división se recuerda al cerrar y abrir la app", async () => {
  let ventana = await entorno.open();
  let { page } = ventana;
  await three(page);
  await divide(page, "uno", "right");
  await expect(panes(page)).toHaveCount(2);
  await page.waitForTimeout(600);
  await requestClose(ventana.child.pid);
  if (await page.getByTestId("close-dialog").isVisible().catch(() => false)) {
    await page.getByTestId("close-stop").click();
  }
  await waitDead(ventana.child.pid);
  await ventana.browser.close().catch(() => {});
  await expectNoProcesses(entorno.dir);

  ventana = await entorno.open();
  ({ page } = ventana);
  await expect(panes(page)).toHaveCount(2);
  await expect(paneOf(page, "tres")).toBeVisible();
  await expect(paneOf(page, "uno")).toBeVisible();
});
