// AG-4 (fase 3 del rediseño): los componentes base en sus estados. Abre la ventana real, carga la galería
// del servidor de desarrollo (`npm --prefix ui run dev`, puerto 5180), fuerza por CDP :hover, :focus-visible y
// :active sobre cada elemento y compara su estilo computado con interactions.md. Guarda capturas y medidas en
// docs/design/capturas/ag4/. Antes: `powershell -File e2e\compilar.ps1` y el servidor de desarrollo en marcha.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Entorno } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CAPTURAS = resolve(AQUI, "../docs/design/capturas/ag4");
const GALERIA = process.env.AF_GALERIA ?? "http://localhost:5180/galeria.html";
mkdirSync(CAPTURAS, { recursive: true });

// Valores del tema oscuro, tal como los devuelve getComputedStyle.
const SECONDARY_BG = "rgba(255, 255, 255, 0.075)";
const FOREGROUND = "rgb(255, 255, 255)";
const SECONDARY_FG = "rgb(188, 189, 198)";
const MUTED_FG = "rgb(135, 136, 143)";
const NONE = "rgba(0, 0, 0, 0)";
/** Píldora: `calc(infinity * 1px)`, que Chromium resuelve a un número enorme en px. */
const PILL = (valor) => Number.parseFloat(valor) > 9000;
/** El anillo de 2 px: a escala 1,25 Chromium lo redondea a píxeles de pantalla y mide 1,6 px. */
const RING = (valor) => Math.abs(Number.parseFloat(valor) - 2) <= 0.4;
const cumple = (medido, valor) => (typeof valor === "function" ? valor(medido) : medido === valor);

/** Estado → lo que interactions.md pide. `undefined`: no se comprueba. */
const ESPERADO = {
  "icon-28": {
    reposo: { backgroundColor: NONE, color: SECONDARY_FG, width: "28px", borderRadius: PILL },
    hover: { backgroundColor: SECONDARY_BG, color: FOREGROUND },
    focus: { backgroundColor: SECONDARY_BG, color: FOREGROUND, outlineStyle: "solid", outlineWidth: RING, outlineOffset: RING },
  },
  "icon-24": { reposo: { width: "24px" } },
  "icon-20": { reposo: { width: "20px" } },
  "icon-open": { reposo: { backgroundColor: SECONDARY_BG, color: FOREGROUND } },
  "icon-disabled": { reposo: { opacity: "0.5", cursor: "not-allowed" }, hover: { backgroundColor: NONE } },
  "button-ghost": {
    reposo: { backgroundColor: NONE, color: SECONDARY_FG, height: "28px", paddingLeft: "10px" },
    hover: { backgroundColor: SECONDARY_BG, color: FOREGROUND },
    focus: { backgroundColor: SECONDARY_BG, color: FOREGROUND, outlineStyle: "solid", outlineWidth: RING },
  },
  "button-primary": { reposo: { backgroundColor: "rgb(47, 113, 227)", color: FOREGROUND, height: "28px" } },
  "button-disabled": { reposo: { opacity: "0.5", cursor: "not-allowed" } },
  "switch-on": { reposo: { width: "44px", height: "24px", backgroundColor: "rgb(47, 113, 227)" } },
  "switch-disabled": { reposo: { opacity: "0.5" } },
  input: { reposo: { height: "28px", borderTopLeftRadius: PILL } },
  // Los que no admiten `data-galeria` se buscan por su `data-testid`.
  '[data-testid="select"]': {
    reposo: { backgroundColor: NONE, color: SECONDARY_FG, height: "28px", borderRadius: PILL },
    hover: { backgroundColor: SECONDARY_BG, color: FOREGROUND },
    focus: { backgroundColor: SECONDARY_BG, outlineStyle: "solid", outlineWidth: RING },
  },
  '[data-testid="tabs-terminal"]': { reposo: { backgroundColor: SECONDARY_BG, color: FOREGROUND, height: "28px" } },
  '[data-testid="tabs-review"]': {
    reposo: { backgroundColor: NONE, color: SECONDARY_FG },
    hover: { color: FOREGROUND },
    focus: { outlineStyle: "solid", outlineWidth: RING },
  },
  '[data-testid="segmented-dark"]': { reposo: { backgroundColor: "rgb(31, 31, 36)", color: FOREGROUND } },
  '[data-testid="segmented-system"]': { reposo: { backgroundColor: NONE, color: SECONDARY_FG }, hover: { color: FOREGROUND } },
  '[data-testid="segmented-light"]': { reposo: { opacity: "0.5", cursor: "not-allowed" } },
};

const estilo = (page, selector) =>
  page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return null;
    const s = getComputedStyle(element);
    return {
      backgroundColor: s.backgroundColor,
      color: s.color,
      opacity: s.opacity,
      cursor: s.cursor,
      width: s.width,
      height: s.height,
      paddingLeft: s.paddingLeft,
      borderRadius: s.borderRadius,
      borderTopLeftRadius: s.borderTopLeftRadius,
      outlineStyle: s.outlineStyle,
      outlineWidth: s.outlineWidth,
      outlineOffset: s.outlineOffset,
      outlineColor: s.outlineColor,
      boxShadow: s.boxShadow,
      transition: s.transition,
    };
  }, selector);

const entorno = new Entorno();
const ventana = await entorno.open();
const { page } = ventana;
const resultado = { estados: {}, fallos: [] };
try {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1.25, mobile: false });
  await page.goto(GALERIA);
  await page.getByRole("heading", { name: "Componentes base" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });

  for (const [nombre, estados] of Object.entries(ESPERADO)) {
    const selector = nombre.startsWith("[") ? nombre : `[data-galeria="${nombre}"]`;
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    resultado.estados[nombre] = {};
    for (const [estado, pide] of Object.entries(estados)) {
      const forzado = { reposo: [], hover: ["hover"], focus: ["focus", "focus-visible"], active: ["active"] }[estado];
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: forzado });
      const medido = await estilo(page, selector);
      resultado.estados[nombre][estado] = medido;
      for (const [propiedad, valor] of Object.entries(pide)) {
        if (!cumple(medido?.[propiedad], valor)) {
          resultado.fallos.push(`${nombre} ${estado} ${propiedad}: ${medido?.[propiedad]}`);
        }
      }
    }
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  }

  await page.screenshot({ path: join(CAPTURAS, "galeria.png") });

  // Menú manejado solo con el teclado: Intro lo abre, escribir busca, Intro marca sin cerrar.
  await page.locator('[data-galeria="menu-trigger"]').focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menu", { name: "Opciones de la conversación" }).waitFor();
  await page.keyboard.type("f");
  resultado.menuBusqueda = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
  if (resultado.menuBusqueda !== "m-pin") resultado.fallos.push(`escribir «f» no lleva a Fijada: ${resultado.menuBusqueda}`);
  await page.keyboard.press("Enter");
  const fijada = await page.getByTestId("m-pin").getAttribute("aria-checked");
  if (fijada !== "false") resultado.fallos.push(`Intro no desmarca Fijada: aria-checked=${fijada}`);
  await page.keyboard.press("Home");
  // Y su submenú: dos abajo hasta Copiar y → lo abre.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menu", { name: "Copiar" }).waitFor();
  const fila = await estilo(page, '[data-testid="m-copy-name"]');
  const menu = await estilo(page, '[role="menu"]');
  resultado.menu = { fila, superficie: menu };
  for (const [propiedad, valor] of Object.entries({ backgroundColor: SECONDARY_BG, color: FOREGROUND, height: "27px", outlineStyle: "none" })) {
    if (fila?.[propiedad] !== valor) resultado.fallos.push(`fila de menú con foco ${propiedad}: ${fila?.[propiedad]} ≠ ${valor}`);
  }
  for (const [propiedad, valor] of Object.entries({ borderRadius: "12px", backgroundColor: "rgb(19, 19, 23)" })) {
    if (menu?.[propiedad] !== valor) resultado.fallos.push(`menú ${propiedad}: ${menu?.[propiedad]} ≠ ${valor}`);
  }
  const reposo = await estilo(page, '[data-testid="m-copy-folder"]');
  if (reposo?.color !== SECONDARY_FG) resultado.fallos.push(`fila de menú en reposo color: ${reposo?.color}`);
  const deshabilitada = await estilo(page, '[data-testid="m-move"]');
  if (deshabilitada?.opacity !== "0.5") resultado.fallos.push(`fila deshabilitada opacidad: ${deshabilitada?.opacity}`);
  await page.screenshot({ path: join(CAPTURAS, "menu.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  resultado.focoTrasMenu = await page.evaluate(() => document.activeElement?.getAttribute("data-galeria"));
  if (resultado.focoTrasMenu !== "menu-trigger") resultado.fallos.push(`el foco no vuelve al disparador del menú: ${resultado.focoTrasMenu}`);

  // Tooltip con atajo.
  await page.locator('[data-galeria="icon-28"]').hover();
  await page.getByRole("tooltip").waitFor();
  resultado.tooltip = await estilo(page, '[role="tooltip"]');
  if (resultado.tooltip?.borderRadius !== "16px") resultado.fallos.push(`tooltip radio: ${resultado.tooltip?.borderRadius}`);
  await page.screenshot({ path: join(CAPTURAS, "tooltip.png") });
  await page.mouse.move(900, 850);

  // Diálogo: foco atrapado, Escape y vuelta del foco.
  await page.locator('[data-galeria="dialog-open"]').click();
  await page.getByRole("dialog").waitFor();
  resultado.focoAlAbrirDialogo = await page.evaluate(() => document.activeElement?.textContent);
  if (resultado.focoAlAbrirDialogo !== "Cancelar") resultado.fallos.push(`el diálogo no entra por Cancelar: ${resultado.focoAlAbrirDialogo}`);
  const dialogo = await estilo(page, '[role="dialog"]');
  if (dialogo?.borderRadius !== "24px") resultado.fallos.push(`diálogo radio: ${dialogo?.borderRadius}`);
  await page.screenshot({ path: join(CAPTURAS, "dialogo.png") });
  const focos = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    focos.push(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))));
  }
  if (focos.includes(false)) resultado.fallos.push("el foco sale del diálogo con Tab");
  await page.keyboard.press("Escape");
  resultado.focoTrasDialogo = await page.evaluate(() => document.activeElement?.getAttribute("data-galeria"));
  if (resultado.focoTrasDialogo !== "dialog-open") resultado.fallos.push(`el foco no vuelve tras el diálogo: ${resultado.focoTrasDialogo}`);

  // Avisos.
  await page.locator('[data-galeria="toast-open"]').click();
  await page.locator('[data-galeria="toast-error"]').click();
  await page.getByTestId("toast").nth(1).waitFor();
  await page.screenshot({ path: join(CAPTURAS, "avisos.png") });
  resultado.avisos = await page.evaluate(() => [...document.querySelectorAll('[data-testid="toast"]')].map((t) => t.getAttribute("role")));

  // Con la galería cargada no hay aplicación que conteste a la petición de cierre: se apaga sin más.
} finally {
  entorno.dispose();
}
writeFileSync(join(CAPTURAS, "medidas.json"), JSON.stringify(resultado, null, 2));
console.log(JSON.stringify({ fallos: resultado.fallos, focoTrasMenu: resultado.focoTrasMenu, focoTrasDialogo: resultado.focoTrasDialogo, avisos: resultado.avisos }, null, 2));
process.exit(resultado.fallos.length ? 1 : 0);
