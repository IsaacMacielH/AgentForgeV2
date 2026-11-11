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

// ---------------------------------------------------------------------------------------------------------
// 4.2 Conversación (40-conversation, 54-worked-for-expanded, 55-user-message-hover).
// Medidas de 40-conversation.png: los puntos del navegador de turnos, de 6 px, con el centro a 13,6 px del
// borde izquierdo de la tarjeta y centrados en su alto; 11,2 px de un punto al siguiente.
// ---------------------------------------------------------------------------------------------------------
const REF_42 = { punto: 6, desdeBorde: 13.6, paso: 11.2 };

const MARKDOWN =
  "Un `git worktree` permite tener varias ramas extraídas a la vez en carpetas distintas, sin clonar el repositorio otra vez ni alternar con `git switch` o `git stash`.\n\nDocumentación oficial: [git-worktree](https://git-scm.com/docs/git-worktree)";

async function conversacion(page, cdp) {
  const r = {};
  await openConversation(page);
  const enviar = async (texto) => {
    await page.getByTestId("composer-input").fill(texto);
    await page.getByTestId("composer-input").press("Enter");
    await pausa(300);
    await page.locator('[data-testid="conversation"][aria-current="true"][data-turn="idle"]').waitFor({ timeout: 30_000 });
    await pausa(300);
  };
  await enviar("usa una tool");
  await enviar("Sin usar herramientas: explica en dos frases qué es un git worktree y añade un enlace a la documentación oficial.");
  await enviar(MARKDOWN);

  // En reposo los pies de las respuestas no se ven; al pasar el ratón por la última, sí.
  const opacidades = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="turn-footer"]')].map((pie) => getComputedStyle(pie).opacity),
    );
  await page.mouse.move(120, 700);
  await pausa(200);
  r.pieEnReposo = await opacidades();
  await page.getByTestId("part-text").last().hover();
  await pausa(200);
  r.pieAlPasar = await opacidades();
  await foto(page, "40-conversacion.png");

  const main = await medir(page, "main");
  const puntos = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="turn-dot"] > span')].map((punto) => {
      const { x, y, width, height } = punto.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, width, height, color: getComputedStyle(punto).backgroundColor };
    }),
  );
  const trabajo = await medir(page, '[data-testid="worked"]', ["font-size", "color", "border-radius"]);
  r.navegador = {
    puntos,
    desdeBorde: puntos.map((punto) => Math.round((punto.x - main.x) * 10) / 10),
    centroTarjeta: main.y + main.height / 2,
    centroPuntos: puntos.length ? (puntos[0].y + puntos.at(-1).y) / 2 : null,
  };
  r.trabajo = trabajo;
  r.errorPx = {
    punto: puntos.length ? Math.abs(puntos[0].width - REF_42.punto) : null,
    desdeBorde: puntos.length ? Math.round(Math.abs(r.navegador.desdeBorde[0] - REF_42.desdeBorde) * 10) / 10 : null,
    paso: puntos.length > 1 ? Math.round(Math.abs(puntos[1].y - puntos[0].y - REF_42.paso) * 10) / 10 : null,
    centrado: puntos.length ? Math.round(Math.abs(r.navegador.centroPuntos - r.navegador.centroTarjeta) * 10) / 10 : null,
    filaTrabajo: trabajo ? Math.abs(trabajo.height - 32) : null,
  };

  // «Trabajó durante…» desplegado, con el primer turno arriba.
  await page.getByTestId("turn-dot").first().click();
  await pausa(300);
  await page.getByTestId("worked").first().click();
  await page.mouse.move(120, 700);
  await foto(page, "54-trabajo.png");
  r.trabajoDesplegado = await medir(page, '[data-testid="worked"]', ["background-color"]);

  // Al pasar el ratón por un mensaje del usuario: su hora y Copiar.
  await page.getByTestId("message-user").nth(1).hover();
  await pausa(200);
  await foto(page, "55-mensaje.png");

  await comparar(page, cdp, "comparar-40-conversacion.png", "40-conversacion.png", "40-conversation.png");
  await comparar(page, cdp, "comparar-54-trabajo.png", "54-trabajo.png", "54-worked-for-expanded.png");
  await comparar(page, cdp, "comparar-55-mensaje.png", "55-mensaje.png", "55-user-message-hover.png");
  return r;
}

// ---------------------------------------------------------------------------------------------------------
// 4.3 Selector rápido (14-search, 24-command-palette). Medidas de 14-search.png: 640 px de ancho, a 204 px
// del borde superior de la ventana (un cuarto de su alto) y centrado en ella; cabecera de 37 px con la
// píldora de modo de 28; filas de 32 px a 4 px del borde, separadas 2 px.
// ---------------------------------------------------------------------------------------------------------
const REF_43 = { caja: { x: 448, y: 204, width: 640 }, cabecera: 37, modo: 28, fila: 32, paso: 34 };

async function selector(page, cdp) {
  const r = {};
  // Unas cuantas conversaciones con nombre, como en la referencia.
  for (const texto of ["Cambiar el folio por taller en planos", "Filtro de KPI completadas hoy", "Prueba de formato de chat"]) {
    await openConversation(page);
    await page.getByTestId("composer-input").fill(texto);
    await page.getByTestId("composer-input").press("Enter");
    await page.locator('[data-testid="conversation"][aria-current="true"][data-turn="idle"]').waitFor({ timeout: 30_000 });
  }
  await page.keyboard.press("Control+k");
  await page.getByTestId("search-palette").waitFor();
  await page.mouse.move(120, 700);
  await foto(page, "14-buscar.png");
  const caja = await medir(page, '[data-testid="search-palette"]', ["border-radius", "background-color", "box-shadow", "backdrop-filter"]);
  const cabecera = await medir(page, '[data-testid="search-palette"] > div:first-child');
  const modo = await medir(page, '[data-testid="search-mode"]', ["border-radius", "background-color"]);
  const filas = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="search-result"]')].slice(0, 2).map((fila) => {
      const { y, height } = fila.getBoundingClientRect();
      return { y, height, fondo: getComputedStyle(fila).backgroundColor, radio: getComputedStyle(fila).borderRadius };
    }),
  );
  r.buscar = { caja, cabecera, modo, filas };
  r.errorPx = {
    caja: error(caja, REF_43.caja),
    cabecera: cabecera ? Math.abs(cabecera.height - REF_43.cabecera) : null,
    modo: modo ? Math.abs(modo.height - REF_43.modo) : null,
    fila: filas[0] ? Math.abs(filas[0].height - REF_43.fila) : null,
    paso: filas[1] ? Math.round(Math.abs(filas[1].y - filas[0].y - REF_43.paso) * 10) / 10 : null,
  };

  // Comandos: `>` cambia de modo.
  await page.getByTestId("search-input").fill(">");
  await pausa(200);
  await foto(page, "24-comandos.png");
  r.comandos = { filas: await page.getByTestId("search-result").count() };
  await page.keyboard.press("Escape");

  await comparar(page, cdp, "comparar-14-buscar.png", "14-buscar.png", "14-search.png");
  await comparar(page, cdp, "comparar-24-comandos.png", "24-comandos.png", "24-command-palette.png");
  return r;
}

// ---------------------------------------------------------------------------------------------------------
// 4.4 Paneles (45-panel-terminal, 46-panel-browser, 44-panel-review, 47-panel-open-file). La referencia pone
// las pestañas en la franja de herramientas y acopla un único panel lateral; AgentForge conserva el lienzo
// (decisión 1 de plan.md) y cada división es su propia tarjeta con su franja de pestañas de 40 px, como la
// franja de herramientas, separadas 8 px (`--card-gap`). Pestañas de 28 px en píldora (interactions.md).
// ---------------------------------------------------------------------------------------------------------
const REF_44 = { franja: 40, pestana: 28, hueco: 8, radio: "12px" };

async function paneles(page, cdp) {
  const r = {};
  await openConversation(page);
  await page.getByTestId("composer-input").fill("edit nuevo.txt");
  await page.getByTestId("composer-input").press("Enter");
  await page.getByTestId("approval-allow").click();
  await page.locator('[data-testid="conversation"][aria-current="true"][data-turn="idle"]').waitFor({ timeout: 30_000 });

  const tarjetas = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="leaf"]')].map((hoja) => {
        const { x, y, width, height } = hoja.getBoundingClientRect();
        const style = getComputedStyle(hoja);
        const franja = hoja.querySelector('[role="tablist"]')?.parentElement?.getBoundingClientRect();
        const pestana = hoja.querySelector('[role="tab"][aria-selected="true"]');
        return {
          x,
          y,
          width,
          height,
          radio: style.borderRadius,
          fondo: style.backgroundColor,
          franja: franja?.height ?? null,
          pestana: pestana
            ? {
                alto: pestana.getBoundingClientRect().height,
                fondo: getComputedStyle(pestana).backgroundColor,
                radio: getComputedStyle(pestana).borderRadius,
              }
            : null,
        };
      }),
    );

  await page.getByTestId("open-terminal").click();
  await page.getByTestId("terminal").waitFor();
  await page.mouse.move(120, 700);
  await foto(page, "45-terminal.png");
  const hojas = await tarjetas();
  r.terminal = {
    hojas,
    cabecera: await medir(page, '[data-testid="terminal"] > header', ["font-size", "font-weight"]),
    main: await medir(page, "main", ["background-color"]),
  };
  const [chat, lateral] = hojas;
  r.errorPx = {
    franja: lateral?.franja != null ? Math.abs(lateral.franja - REF_44.franja) : null,
    pestana: lateral?.pestana ? Math.abs(lateral.pestana.alto - REF_44.pestana) : null,
    hueco: chat && lateral ? Math.round(Math.abs(lateral.x - (chat.x + chat.width) - REF_44.hueco) * 10) / 10 : null,
    radio: lateral?.radio === REF_44.radio && chat?.radio === REF_44.radio ? 0 : 1,
  };

  await page.getByTestId("open-browser").click();
  await page.getByTestId("browser").waitFor();
  await page.getByTestId("browser-address").fill("about:blank");
  await page.getByTestId("browser-address").press("Enter");
  await pausa(500);
  await page.mouse.move(120, 700);
  await foto(page, "46-navegador.png");
  r.navegador = {
    barra: await medir(page, '[data-testid="browser"] > form'),
    direccion: await medir(page, '[data-testid="browser-address"]', ["border-radius", "background-color", "font-size"]),
  };

  await page.getByTestId("open-diff").click();
  await page.getByTestId("diff-panel").waitFor();
  await pausa(400);
  await foto(page, "44-cambios.png");
  r.cambios = { cabecera: await medir(page, '[data-testid="diff-panel"] > header') };

  await page.getByTestId("open-files").click();
  await page.getByTestId("files-panel").waitFor();
  await pausa(400);
  await foto(page, "47-archivos.png");
  r.archivos = { fila: await medir(page, '[data-testid="file-entry"]', ["border-radius"]) };

  await comparar(page, cdp, "comparar-45-terminal.png", "45-terminal.png", "45-panel-terminal.png");
  await comparar(page, cdp, "comparar-46-navegador.png", "46-navegador.png", "46-panel-browser.png");
  await comparar(page, cdp, "comparar-44-cambios.png", "44-cambios.png", "44-panel-review.png");
  await comparar(page, cdp, "comparar-47-archivos.png", "47-archivos.png", "47-panel-open-file.png");
  return r;
}

// ---------------------------------------------------------------------------------------------------------
// 4.5 Ajustes (28-settings, 30-settings-appearance, 32-settings-notifications, 33-settings-models,
// 29-settings-application). Medidas de 30-settings-appearance.png: 1024 × 653 (como mucho el 80 % del alto),
// radio 24; navegación de 200 px (inventory.md dice 240, la captura mide 200,8) con filas de 30; el cierre, de 28 px, con su centro a 29 px del borde derecho
// y a 30 del superior.
// ---------------------------------------------------------------------------------------------------------
const REF_45 = { caja: { width: 1024, height: 653 }, nav: 200, fila: 30, cierre: { derecha: 29, arriba: 30 } };

async function ajustes(page, cdp) {
  const r = {};
  await openConversation(page);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings").waitFor();
  await page.mouse.move(120, 790);
  await foto(page, "28-ajustes.png");
  const caja = await medir(page, '[data-testid="settings"]', ["border-radius", "background-color", "box-shadow"]);
  const nav = await medir(page, '[data-testid="settings"] nav', ["background-color"]);
  const fila = await medir(page, '[data-testid="settings-nav-permisos"]', ["background-color", "border-radius", "font-size"]);
  const cierre = await medir(page, '[data-testid="close-settings"]');
  const titulo = await medir(page, '[data-testid="settings"] h3', ["font-size", "font-weight"]);
  r.ajustes = { caja, nav, fila, cierre, titulo };
  r.errorPx = {
    caja: error(caja, REF_45.caja),
    nav: nav ? Math.abs(nav.width - REF_45.nav) : null,
    fila: fila ? Math.abs(fila.height - REF_45.fila) : null,
    cierre:
      caja && cierre
        ? Math.max(
            Math.abs(caja.x + caja.width - (cierre.x + cierre.width / 2) - REF_45.cierre.derecha),
            Math.abs(cierre.y + cierre.height / 2 - caja.y - REF_45.cierre.arriba),
          )
        : null,
    radio: caja?.["border-radius"] === "24px" ? 0 : 1,
  };

  for (const [seccion, nombre] of [
    ["apariencia", "30-apariencia.png"],
    ["avisos", "32-avisos.png"],
    ["proveedores", "33-proveedores.png"],
    ["version", "29-version.png"],
  ]) {
    await page.getByTestId(`settings-nav-${seccion}`).click();
    await page.getByTestId(`settings-${seccion}`).waitFor();
    await page.mouse.move(120, 790);
    await foto(page, nombre);
  }
  r.apariencia = { segmentado: await page.evaluate(() => null) };
  await page.getByTestId("settings-nav-apariencia").click();
  r.apariencia.segmentado = await medir(page, '[data-testid="settings-steps"]', ["background-color", "border-radius", "box-shadow"]);
  await page.keyboard.press("Escape");
  await page.getByTestId("settings").waitFor({ state: "detached" });
  r.escapeCierra = true;

  await comparar(page, cdp, "comparar-28-ajustes.png", "28-ajustes.png", "28-settings.png");
  await comparar(page, cdp, "comparar-30-apariencia.png", "30-apariencia.png", "30-settings-appearance.png");
  await comparar(page, cdp, "comparar-32-avisos.png", "32-avisos.png", "32-settings-notifications.png");
  await comparar(page, cdp, "comparar-33-proveedores.png", "33-proveedores.png", "33-settings-models.png");
  await comparar(page, cdp, "comparar-29-version.png", "29-version.png", "29-settings-application.png");
  return r;
}

// ---------------------------------------------------------------------------------------------------------
// 4.6 Inbox, equipo y roles, y tarjeta de aprobación. Son de AgentForge: la referencia no tiene equivalente
// (inventory.md; la tarjeta de aprobación «sin observar»). Se comparan con la vista de la referencia más
// cercana y se mide que usen los valores de los componentes base: botones en píldora de 28 (24 en la barra
// lateral, ~estimado), interruptores de 44 × 24 y Permitir en --primary.
// ---------------------------------------------------------------------------------------------------------
async function propias(page, cdp) {
  const r = {};
  await openConversation(page);

  // Tarjeta de aprobación: una escritura en Preguntar.
  await page.getByTestId("composer-input").fill("edit nuevo.txt");
  await page.getByTestId("composer-input").press("Enter");
  await page.getByTestId("approval-card").waitFor();
  await page.mouse.move(120, 790);
  await foto(page, "aprobacion.png");
  r.aprobacion = {
    tarjeta: await medir(page, '[data-testid="approval-card"]', ["border-radius", "border-color", "background-color"]),
    permitir: await medir(page, '[data-testid="approval-allow"]', ["border-radius", "background-color"]),
    rechazar: await medir(page, '[data-testid="approval-deny"]', ["border-radius", "background-color"]),
  };
  // Su menú de recordar.
  if (await page.getByTestId("approval-remember").count()) {
    await page.getByTestId("approval-remember").click();
    await pausa(300);
    await foto(page, "aprobacion-recordar.png");
    await page.keyboard.press("Escape");
  }

  // El Inbox de la barra lateral, con la petición pendiente.
  r.inbox = {
    permitir: await medir(page, '[data-testid="inbox-allow"]', ["border-radius", "background-color"]),
    rechazar: await medir(page, '[data-testid="inbox-deny"]', ["border-radius"]),
  };
  await page.getByTestId("approval-allow").click();
  await page.locator('[data-testid="conversation"][aria-current="true"][data-turn="idle"]').waitFor({ timeout: 30_000 });

  // Orquestar y su equipo.
  await page.getByTestId("work-mode").click();
  await page.getByTestId("work-mode-orquestar").click();
  await page.getByTestId("team").waitFor();
  await page.mouse.move(120, 790);
  await foto(page, "equipo.png");
  r.equipo = {
    panel: await medir(page, '[data-testid="work-mode-panel"]', ["border-radius", "background-color"]),
    interruptor: await medir(page, '[data-testid="team-role-toggle"]', ["border-radius", "background-color"]),
    segmentado: await medir(page, '[role="radiogroup"][aria-label="Forma de trabajo"]', ["border-radius", "background-color"]),
  };
  await page.keyboard.press("Escape");

  // Ajustes → Roles, con el editor de un rol nuevo.
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-nav-roles").click();
  await page.getByTestId("role-new").click();
  await page.getByTestId("role-editor").waitFor();
  await page.getByTestId("role-editor").scrollIntoViewIfNeeded();
  await page.mouse.move(120, 790);
  await foto(page, "roles.png");
  r.roles = {
    guardar: await medir(page, '[data-testid="role-save"]', ["border-radius", "background-color"]),
    cli: await medir(page, '[data-testid="role-agent"]', ["border-radius"]),
    nombre: await medir(page, '[data-testid="role-name"]', ["border-radius", "background-color"]),
  };
  await page.keyboard.press("Escape");

  const alto = (caja, esperado) => (caja ? Math.abs(caja.height - esperado) : null);
  const pildora = (caja) => (caja && Number.parseFloat(caja["border-radius"]) >= 9999 ? 0 : 1);
  r.errorPx = {
    permitir: alto(r.aprobacion.permitir, 28),
    permitirPildora: pildora(r.aprobacion.permitir),
    inbox: alto(r.inbox.permitir, 24),
    interruptor: r.equipo.interruptor ? Math.max(Math.abs(r.equipo.interruptor.width - 44), Math.abs(r.equipo.interruptor.height - 24)) : null,
    guardar: alto(r.roles.guardar, 28),
    nombrePildora: pildora(r.roles.nombre),
  };

  await comparar(page, cdp, "comparar-aprobacion.png", "aprobacion.png", "19-permissions-selector.png");
  await comparar(page, cdp, "comparar-equipo.png", "equipo.png", "18-model-selector.png");
  await comparar(page, cdp, "comparar-roles.png", "roles.png", "28-settings.png");
  return r;
}

const SUBTAREAS = { 1: inicio, 2: conversacion, 3: selector, 4: paneles, 5: ajustes, 6: propias };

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
