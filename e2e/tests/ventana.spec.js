// H9.5-06: la ventana se comporta como una aplicación y no como una página web.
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

/** Lanza un `contextmenu` sobre el elemento y dice si la interfaz lo canceló. */
const cancelado = (page, selector) =>
  page.evaluate((selector) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.querySelector(selector).dispatchEvent(event);
    return event.defaultPrevented;
  }, selector);

test("el clic derecho no abre el menú del navegador, salvo en los campos de texto", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  expect(await cancelado(page, "aside"), "sobre la barra lateral").toBe(true);
  expect(await cancelado(page, "body"), "sobre el documento").toBe(true);
  expect(
    await cancelado(page, '[data-testid="composer-input"]'),
    "sobre el compositor, que necesita cortar y pegar",
  ).toBe(false);
});

test("el documento no se desplaza: ni el gesto horizontal ni el vertical mueven la interfaz", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await page.mouse.move(600, 300);
  await page.mouse.wheel(400, 400);
  await page.mouse.wheel(-400, -400);
  const medida = await page.evaluate(() => ({
    x: window.scrollX,
    y: window.scrollY,
    ancho: document.documentElement.scrollWidth - window.innerWidth,
    alto: document.documentElement.scrollHeight - window.innerHeight,
    rebote: getComputedStyle(document.documentElement).overscrollBehaviorX,
    desborda: getComputedStyle(document.body).overflowX,
  }));
  expect(medida.x).toBe(0);
  expect(medida.y).toBe(0);
  expect(medida.ancho, "el contenido cabe a lo ancho").toBeLessThanOrEqual(0);
  expect(medida.alto, "el contenido cabe a lo alto").toBeLessThanOrEqual(0);
  expect(medida.rebote).toBe("none");
  expect(medida.desborda).toBe("hidden");
});
