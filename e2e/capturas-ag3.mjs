// AG-3 (fase 2 del rediseño): estructura de la ventana. A la escala de la referencia (1536 × 816 px CSS a 1,25)
// mide por CDP la franja, la barra lateral y la tarjeta y las compara con screenshots/01-inicio.png, que tiene
// encima su barra de menús de 35 px (AgentForge no la tiene: decisión 2 de plan.md). Guarda capturas de
// inicio, conversación, barra plegada, asomada y redimensionada, y la superposición en modo diferencia.
// Antes: `powershell -File e2e\compilar.ps1`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Entorno, openConversation, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CAPTURAS = resolve(AQUI, "../docs/design/capturas/ag3");
const REFERENCIA = resolve(AQUI, "../docs/antigravity-reference/screenshots");
mkdirSync(CAPTURAS, { recursive: true });

/** La barra de menús de la referencia: todo lo suyo está 35 px más abajo. */
const MENUS = 35;
/** Medidas de 01-inicio.png (px CSS, sin la barra de menús), leídas píxel a píxel. */
const ESPERADO = {
  franja: { x: 0, y: 0, width: 1536, height: 40 },
  barra: { x: 0, y: 40, width: 275, height: 776 },
  tarjeta: { x: 276, y: 40, width: 1252, height: 768 },
};

const pausa = (ms) => new Promise((done) => setTimeout(done, ms));

const cajas = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const card = document.querySelector("main");
    return {
      franja: box('[data-testid="toolbar"]'),
      barra: box("#sidebar"),
      tarjeta: box("main"),
      radioTarjeta: card ? getComputedStyle(card).borderRadius : null,
      fondoLienzo: getComputedStyle(document.querySelector("#root > div")).backgroundColor,
      fondoTarjeta: card ? getComputedStyle(card).backgroundColor : null,
      filoTarjeta: card ? getComputedStyle(card, "::after").boxShadow : null,
      fila: box('[data-testid="conversation"]'),
      nueva: box('[data-testid="new-conversation"]'),
      ajustes: box('[data-testid="open-settings"]'),
      botones: ["logo", "toggle-sidebar", "go-back", "go-forward", "open-search"].map((id) =>
        box(`[data-testid="${id}"]`),
      ),
      miga: box('[data-testid="crumb-project"]'),
    };
  });

/** Diferencia máxima, en px, entre lo medido y lo esperado. */
function error(medido, esperado) {
  if (!medido) return Number.POSITIVE_INFINITY;
  return Math.max(...["x", "y", "width", "height"].map((k) => Math.abs(medido[k] - esperado[k])));
}

/** Compone imágenes en la propia ventana (blob:, que la CSP admite) y la captura. */
async function componer(page, cdp, salida, capas, modo) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: modo === "lado" ? 3072 : 1536,
    height: 816,
    deviceScaleFactor: 1.25,
    mobile: false,
  });
  const datos = capas.map(({ archivo, recorte }) => ({ base64: readFileSync(archivo).toString("base64"), recorte }));
  await page.evaluate(
    async ({ datos, modo }) => {
      document.getElementById("componer")?.remove();
      const caja = document.createElement("div");
      caja.id = "componer";
      caja.style.cssText = `position:fixed;inset:0;z-index:99999;background:#000;${modo === "lado" ? "display:flex" : ""}`;
      for (const [index, { base64, recorte }] of datos.entries()) {
        const blob = new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "image/png" });
        const img = document.createElement("img");
        img.src = URL.createObjectURL(blob);
        await img.decode();
        // Las capturas son de 1920 × 1020 px: a 1536 px CSS de ancho. `recorte` sube la imagen (la barra de menús).
        img.style.cssText =
          modo === "lado"
            ? `width:1536px;flex:none;object-fit:none;object-position:0 ${-recorte * 1.25}px;height:816px;object-fit:cover`
            : `position:absolute;left:0;top:${-recorte}px;width:1536px;${index > 0 ? "mix-blend-mode:difference" : ""}`;
        caja.append(img);
      }
      document.body.append(caja);
    },
    { datos, modo },
  );
  await page.screenshot({ path: join(CAPTURAS, salida) });
  await page.evaluate(() => document.getElementById("componer")?.remove());
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1536, height: 816, deviceScaleFactor: 1.25, mobile: false });
}

const entorno = new Entorno();
const ventana = await entorno.open();
const { page } = ventana;
const resultado = {};
try {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1536, height: 816, deviceScaleFactor: 1.25, mobile: false });
  await page.evaluate(() => localStorage.removeItem("af.sidebar.ancho"));
  await page.reload();
  await page.getByTestId("connection").waitFor();

  await openConversation(page);
  await pausa(600);
  await page.screenshot({ path: join(CAPTURAS, "01-inicio.png") });
  const inicio = await cajas(page);
  resultado.inicio = inicio;
  resultado.errorPx = Object.fromEntries(Object.entries(ESPERADO).map(([k, v]) => [k, error(inicio[k], v)]));

  await say(page, "hola");
  await page.getByTestId("transcript").waitFor();
  await pausa(1500);
  await page.screenshot({ path: join(CAPTURAS, "52-conversacion.png") });
  resultado.conversacion = await cajas(page);

  // Plegada: la tarjeta pasa a 8 px del borde (screenshots/25-sidebar-collapsed.png).
  await page.keyboard.press("Control+b");
  await pausa(700);
  await page.screenshot({ path: join(CAPTURAS, "25-plegada.png") });
  resultado.plegada = await cajas(page);

  // Asomada: el ratón en el borde izquierdo la saca sobre el contenido, sin moverlo.
  await page.mouse.move(2, 400);
  await page.getByTestId("sidebar-peek").waitFor();
  await pausa(600);
  await page.screenshot({ path: join(CAPTURAS, "asomada.png") });
  resultado.asomada = { ...(await cajas(page)), barra: await page.getByTestId("sidebar-peek").boundingBox() };
  await page.mouse.move(900, 400, { steps: 5 });
  await page.getByTestId("sidebar-peek").waitFor({ state: "detached" });
  resultado.asomadaSeVa = true;
  await page.keyboard.press("Control+b");
  await pausa(700);

  // Redimensionar: con el ratón hasta 320 px y con el teclado vuelta atrás.
  const divisor = page.getByTestId("sidebar-resize");
  const caja = await divisor.boundingBox();
  await page.mouse.move(caja.x + caja.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(320, 400, { steps: 6 });
  await page.mouse.up();
  resultado.arrastrada = (await cajas(page)).barra;
  await page.screenshot({ path: join(CAPTURAS, "redimensionada.png") });
  await divisor.focus();
  await page.keyboard.press("Enter");
  resultado.trasIntro = (await cajas(page)).barra;
  await page.keyboard.press("ArrowRight");
  resultado.trasFlecha = (await cajas(page)).barra;
  await page.keyboard.press("Enter");

  // Lado a lado y superpuestas (la referencia sin su barra de menús).
  await componer(page, cdp, "comparar-inicio.png", [
    { archivo: join(CAPTURAS, "01-inicio.png"), recorte: 0 },
    { archivo: join(REFERENCIA, "01-inicio.png"), recorte: MENUS },
  ], "lado");
  await componer(page, cdp, "superpuesta-inicio.png", [
    { archivo: join(CAPTURAS, "01-inicio.png"), recorte: 0 },
    { archivo: join(REFERENCIA, "01-inicio.png"), recorte: MENUS },
  ], "encima");
  await componer(page, cdp, "comparar-conversacion.png", [
    { archivo: join(CAPTURAS, "52-conversacion.png"), recorte: 0 },
    { archivo: join(REFERENCIA, "52-conversation-top.png"), recorte: MENUS },
  ], "lado");
  await componer(page, cdp, "comparar-plegada.png", [
    { archivo: join(CAPTURAS, "25-plegada.png"), recorte: 0 },
    { archivo: join(REFERENCIA, "25-sidebar-collapsed.png"), recorte: MENUS },
  ], "lado");

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
} finally {
  entorno.dispose();
}
writeFileSync(join(CAPTURAS, "medidas.json"), JSON.stringify(resultado, null, 2));
console.log(JSON.stringify(resultado, null, 2));
