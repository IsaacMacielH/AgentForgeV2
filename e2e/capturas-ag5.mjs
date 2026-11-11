// AG-5 (fase 4 del rediseño): pantalla por pantalla. A la escala de la referencia (1536 × 816 px CSS a 1,25)
// abre la ventana real, lleva cada pantalla al estado de su captura en screenshots/, mide por CDP lo que
// la referencia fija y guarda la captura, la comparación lado a lado (AgentForge a la izquierda) y las
// medidas en docs/design/capturas/ag5/.
//
// Uso: node e2e/capturas-ag5.mjs <subtarea…>   (1 a 6; sin argumentos, todas)
// Antes: `powershell -File e2e\compilar.ps1`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Entorno, openConversation, requestClose, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CAPTURAS = resolve(AQUI, "../docs/design/capturas/ag5");
const REFERENCIA = resolve(AQUI, "../docs/antigravity-reference/screenshots");
mkdirSync(CAPTURAS, { recursive: true });

/** La barra de menús de la referencia: todo lo suyo está 35 px más abajo. */
const MENUS = 35;
const ESCALA = 1.25;

const pausa = (ms) => new Promise((done) => setTimeout(done, ms));

/** Caja y estilo computado de lo que casa con `selector`, en px CSS. */
function medir(page, selector, props = []) {
  return page.evaluate(
    ({ selector, props }) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const round = (value) => Math.round(value * 10) / 10;
      return {
        x: round(x),
        y: round(y),
        width: round(width),
        height: round(height),
        ...Object.fromEntries(props.map((prop) => [prop, style.getPropertyValue(prop)])),
      };
    },
    { selector, props },
  );
}

/** Diferencia máxima, en px, entre lo medido y lo esperado (solo las claves que da lo esperado). */
function error(medido, esperado) {
  if (!medido) return null;
  return Math.round(Math.max(...Object.keys(esperado).map((k) => Math.abs(medido[k] - esperado[k]))) * 10) / 10;
}

/** Compone la captura de AgentForge y la de la referencia lado a lado en la propia ventana, y la guarda. */
async function comparar(page, cdp, salida, propia, referencia) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 3072, height: 816, deviceScaleFactor: ESCALA, mobile: false });
  const datos = [
    { base64: readFileSync(join(CAPTURAS, propia)).toString("base64"), recorte: 0 },
    { base64: readFileSync(join(REFERENCIA, referencia)).toString("base64"), recorte: MENUS },
  ];
  await page.evaluate(async (datos) => {
    document.getElementById("componer")?.remove();
    const caja = document.createElement("div");
    caja.id = "componer";
    caja.style.cssText = "position:fixed;inset:0;z-index:99999;background:#000;display:flex";
    for (const { base64, recorte } of datos) {
      const blob = new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "image/png" });
      const img = document.createElement("img");
      img.src = URL.createObjectURL(blob);
      await img.decode();
      // Las capturas son de 1920 × 1020 px: 1536 px CSS de ancho. `recorte` sube la de la referencia.
      img.style.cssText = `width:1536px;height:816px;flex:none;object-fit:cover;object-position:0 ${-recorte * 1.25}px`;
      caja.append(img);
    }
    document.body.append(caja);
  }, datos);
  await page.screenshot({ path: join(CAPTURAS, salida) });
  await page.evaluate(() => document.getElementById("componer")?.remove());
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1536, height: 816, deviceScaleFactor: ESCALA, mobile: false });
}

async function foto(page, nombre) {
  await pausa(400);
  await page.screenshot({ path: join(CAPTURAS, nombre) });
}

// ---------------------------------------------------------------------------------------------------------
// 4.1 Inicio y compositor (01-inicio, 23-composer-typed, 15, 16, 18, 19).
// Medidas de la referencia leídas píxel a píxel en 01-inicio.png, sin la barra de menús. La tarjeta de
// contenido de AgentForge es 35 px más alta (no hay barra de menús) y el compositor va pegado a su borde
// inferior: lo vertical del compositor se compara contra ese borde (773 en la referencia).
// ---------------------------------------------------------------------------------------------------------
const FONDO_REF = 773;
const REF_41 = {
  marco: { x: 518, y: 630.8 - FONDO_REF, width: 768, height: 118 },
  franja: { height: 36 },
  enviar: { x: 1251.2, y: 713.8 - FONDO_REF, width: 28, height: 28 },
  /** Centro vertical del saludo y borde superior de la marca. */
  saludo: { centro: 412.6 },
  marca: { y: 277 },
};

async function inicio(page, cdp) {
  const r = {};
  await openConversation(page);
  await page.getByTestId("home").waitFor();
  await page.mouse.move(1500, 120);
  await foto(page, "01-inicio.png");
  const marco = await medir(page, '[data-testid="composer"]', ["border-radius", "background-color", "box-shadow"]);
  const franja = await medir(page, '[data-testid="composer-strip"]');
  const tarjeta = await medir(page, '[data-testid="composer"] > .rounded-composer', ["border-radius", "background-color"]);
  const enviar = await medir(page, '[data-testid="send"]', ["background-color", "color", "border-radius", "box-shadow"]);
  const saludo = await medir(page, '[data-testid="home"] h2', ["font-size", "line-height", "letter-spacing", "font-weight"]);
  const marca = await medir(page, ".home-mark", ["opacity", "mask-image"]);
  const brillo = await page.evaluate(() => getComputedStyle(document.querySelector(".home-glow")).backgroundImage);
  const pildoras = {};
  for (const id of ["project-picker", "environment-picker", "work-mode", "agent-picker", "mode-select", "add-files"]) {
    pildoras[id] = await medir(page, `[data-testid="${id}"]`, ["border-radius", "font-size", "color"]);
  }
  const campo = await medir(page, '[data-testid="composer-input"]', ["font-size", "line-height", "padding-top", "min-height"]);
  const main = await medir(page, "main");
  const fondo = main.y + main.height;
  const desdeFondo = (caja) => caja && { ...caja, y: Math.round((caja.y - fondo) * 10) / 10 };
  r.inicio = { main, marco, franja, tarjeta, enviar, saludo, marca, brillo, pildoras, campo };
  r.errorPx = {
    marco: error(desdeFondo(marco), REF_41.marco),
    franja: error(franja, REF_41.franja),
    enviar: error(desdeFondo(enviar), REF_41.enviar),
    saludo: saludo ? Math.round(Math.abs(saludo.y + saludo.height / 2 - REF_41.saludo.centro) * 10) / 10 : null,
    marca: error(marca, REF_41.marca),
  };

  // Con texto: el botón pasa a azul con la flecha.
  await page.getByTestId("composer-input").fill("hola");
  await page.mouse.move(1500, 120);
  await foto(page, "23-escrito.png");
  r.escrito = { enviar: await medir(page, '[data-testid="send"]', ["background-color", "color"]) };

  // Los cuatro desplegables del compositor.
  const abrir = async (id, nombre, superficie) => {
    await page.getByTestId(id).click();
    await pausa(300);
    await foto(page, nombre);
    const caja = await medir(page, superficie, ["border-radius", "background-color", "box-shadow"]);
    await page.keyboard.press("Escape");
    await pausa(200);
    return caja;
  };
  r.permisos = await abrir("mode-select", "19-permisos.png", '[role="menu"]');
  r.entorno = await abrir("environment-picker", "16-entorno.png", '[data-testid="roots"]');
  r.proyecto = await abrir("project-picker", "15-proyecto.png", '[role="menu"]');
  r.modelo = await abrir("agent-picker", "18-modelo.png", '[data-testid="agent-panel"]');

  // Elegir proyecto para una conversación nueva tiene la misma forma.
  await page.getByTestId("composer-input").fill("");
  await page.getByTestId("new-conversation").click();
  await page.getByTestId("project-choice").first().waitFor();
  await foto(page, "inicio-proyectos.png");
  await page.getByTestId("new-cancel").click();

  await comparar(page, cdp, "comparar-01-inicio.png", "01-inicio.png", "01-inicio.png");
  await comparar(page, cdp, "comparar-23-escrito.png", "23-escrito.png", "23-composer-typed.png");
  await comparar(page, cdp, "comparar-19-permisos.png", "19-permisos.png", "19-permissions-selector.png");
  await comparar(page, cdp, "comparar-16-entorno.png", "16-entorno.png", "16-environment-selector.png");
  await comparar(page, cdp, "comparar-15-proyecto.png", "15-proyecto.png", "15-project-selector.png");
  await comparar(page, cdp, "comparar-18-modelo.png", "18-modelo.png", "18-model-selector.png");
  return r;
}

const SUBTAREAS = { 1: inicio };

const pedidas = process.argv.slice(2).length > 0 ? process.argv.slice(2) : Object.keys(SUBTAREAS);
for (const n of pedidas) {
  const paso = SUBTAREAS[n];
  if (!paso) throw new Error(`no hay subtarea ${n}`);
  const entorno = new Entorno();
  const ventana = await entorno.open();
  const { page } = ventana;
  let resultado;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1536, height: 816, deviceScaleFactor: ESCALA, mobile: false });
    await page.evaluate(() => localStorage.removeItem("af.sidebar.ancho"));
    await page.reload();
    await page.getByTestId("connection").waitFor();
    resultado = await paso(page, cdp, entorno);
    requestClose(ventana.child.pid);
    await waitDead(ventana.child.pid).catch(() => {});
  } finally {
    entorno.dispose();
  }
  writeFileSync(join(CAPTURAS, `medidas-4.${n}.json`), JSON.stringify(resultado, null, 2));
  console.log(`4.${n}`, JSON.stringify(resultado.errorPx ?? {}, null, 0));
}
