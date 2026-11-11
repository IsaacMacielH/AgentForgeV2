// AG-2 (fase 1 del rediseño): capturas de inicio y de una conversación a la escala de la referencia
// (1536 × 816 px CSS a 1,25), estilos computados de barra lateral, contenido y compositor, y la fuente
// con que se dibuja el texto, también sin red. Escribe en docs/design/capturas/ag2/ y saca un JSON.
// Antes: `powershell -File e2e\compilar.ps1`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Entorno, openConversation, requestClose, say, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CAPTURAS = resolve(AQUI, "../docs/design/capturas/ag2");
mkdirSync(CAPTURAS, { recursive: true });

const pausa = (ms) => new Promise((done) => setTimeout(done, ms));

/** Estilos computados de lo que mide la fase 1. */
const medir = (page) =>
  page.evaluate(() => {
    const css = (element, ...props) => {
      if (!element) return null;
      const style = getComputedStyle(element);
      return Object.fromEntries(props.map((prop) => [prop, style.getPropertyValue(prop)]));
    };
    const aside = document.querySelector("aside");
    const main = document.querySelector("main");
    const composer = document.querySelector('[data-testid="composer"]');
    const input = document.querySelector('[data-testid="composer-input"]');
    const placeholder = input ? getComputedStyle(input, "::placeholder").color : null;
    return {
      html: { theme: document.documentElement.dataset.theme, contrast: document.documentElement.dataset.contrast },
      body: css(document.body, "background-color", "color", "font-family", "font-size", "line-height", "font-weight", "font-variation-settings"),
      barraLateral: css(aside, "background-color", "color", "border-right-color", "border-right-width"),
      filaBarra: css(aside?.querySelector('[data-testid="conversation-row"] button, [data-testid="conversation"]'), "color", "font-size", "line-height", "background-color", "box-shadow"),
      cabeceraProyectos: css(document.querySelector('[data-testid="projects-collapse"]'), "color", "font-size", "line-height", "font-weight", "letter-spacing"),
      respuesta: css(document.querySelector('[data-testid="part-text"]'), "color", "font-size", "line-height"),
      contenido: css(main, "background-color", "color"),
      raiz: css(document.querySelector("#root > div"), "background-color"),
      compositorMarco: css(composer, "background-color", "border-radius", "box-shadow"),
      compositorTarjeta: css(composer?.firstElementChild, "background-color", "border-radius", "box-shadow"),
      compositorCampo: { ...css(input, "color", "font-size", "line-height", "font-family"), placeholder },
      mensajeUsuario: css(document.querySelector('[data-testid="message-user"] .shadow-user-bubble') ?? document.querySelector('[data-testid="message-user"]'), "background-color", "color", "border-radius", "box-shadow"),
      fuentes: [...document.fonts].map((face) => `${face.family} ${face.weight} ${face.status}`),
      flexCargada: document.fonts.check('14px "Google Sans Flex"'),
      codeCargada: document.fonts.check('13px "Google Sans Code"'),
    };
  });

/** La fuente con que Chromium dibuja de verdad cada texto (no la que pide el CSS). */
async function fuenteReal(page, cdp, selectores) {
  // CDP solo informa de los nodos con texto propio: se marca el primero de cada selector.
  await page.evaluate((lista) => {
    for (const [nombre, selector] of lista) {
      const base = document.querySelector(selector);
      if (!base) continue;
      const walker = document.createTreeWalker(base, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => (node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
      });
      walker.nextNode()?.parentElement?.setAttribute("data-fuente", nombre);
    }
  }, Object.entries(selectores));
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  const out = {};
  for (const nombre of Object.keys(selectores)) {
    const selector = `[data-fuente="${nombre}"]`;
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) {
      out[nombre] = "no encontrado";
      continue;
    }
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    out[nombre] = fonts.map((font) => `${font.familyName} (${font.isCustomFont ? "empaquetada" : "del sistema"}, ${font.glyphCount} glifos)`);
  }
  return out;
}

const entorno = new Entorno();
const ventana = await entorno.open();
const { page } = ventana;
const resultado = {};
try {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1536, height: 816, deviceScaleFactor: 1.25, mobile: false });

  // Sin red desde el principio: se recarga la ventana con el emulador sin conexión.
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const remotas = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!/^(tauri|ipc|http:\/\/(ipc|tauri)\.localhost|data|blob)/.test(request.url()) && url.hostname !== "localhost") remotas.push(request.url());
  });
  await page.reload();
  await page.getByTestId("connection").waitFor();
  await page.evaluate(() => document.fonts.ready);

  await openConversation(page);
  await pausa(500);
  await page.screenshot({ path: join(CAPTURAS, "01-inicio.png") });
  resultado.inicio = await medir(page);
  resultado.fuenteRealInicio = await fuenteReal(page, cdp, {
    filaBarra: '[data-testid="conversation-row"]',
    nuevaConversacion: '[data-testid="new-conversation"]',
    rutaEnMono: '[data-testid="roots"] .font-mono',
  });

  await say(page, "hola");
  await page.getByTestId("transcript").waitFor();
  await pausa(1500);
  await say(page, "Resume el estado del proyecto en una lista y una tabla");
  await pausa(2000);
  await page.screenshot({ path: join(CAPTURAS, "52-conversacion.png") });
  resultado.conversacion = await medir(page);
  resultado.fuenteRealConversacion = await fuenteReal(page, cdp, {
    mensajeUsuario: '[data-testid="message-user"]',
    respuesta: '[data-testid="part-text"]',
    filaBarra: '[data-testid="conversation-row"]',
  });
  resultado.peticionesRemotas = remotas;
  resultado.sinRed = await page.evaluate(() => !navigator.onLine);

  // Lado a lado con la referencia: AgentForge a la izquierda. Se compone en la propia ventana con blob:,
  // que la CSP admite, y a escala 1 para que cada captura conserve sus 1920 × 1020 px.
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 3840, height: 1020, deviceScaleFactor: 1, mobile: false });
  const REFERENCIA = resolve(AQUI, "../docs/antigravity-reference/screenshots");
  for (const [salida, nuestra, suya] of [
    ["comparar-inicio.png", "01-inicio.png", "01-inicio.png"],
    ["comparar-conversacion.png", "52-conversacion.png", "52-conversation-top.png"],
  ]) {
    const imagenes = [readFileSync(join(CAPTURAS, nuestra)), readFileSync(join(REFERENCIA, suya))].map((b) => b.toString("base64"));
    await page.evaluate(async (lista) => {
      document.getElementById("comparar")?.remove();
      const caja = document.createElement("div");
      caja.id = "comparar";
      caja.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;background:var(--background)";
      for (const base64 of lista) {
        const blob = new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "image/png" });
        const img = document.createElement("img");
        img.src = URL.createObjectURL(blob);
        img.style.cssText = "width:1920px;height:1020px;flex:none";
        caja.append(img);
        await img.decode();
      }
      document.body.append(caja);
    }, imagenes);
    await page.screenshot({ path: join(CAPTURAS, salida) });
  }

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
} finally {
  entorno.dispose();
}
writeFileSync(join(CAPTURAS, "medidas.json"), JSON.stringify(resultado, null, 2));
console.log(JSON.stringify(resultado, null, 2));
