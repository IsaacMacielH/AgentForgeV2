// AH-13: la pestaña Grafo del panel de Anthill, en la ventana real con fake-agent.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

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

/** El panel (o la pestaña que lo ocupa) a ese ancho, arrastrando su divisor. */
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

/** Pone la conversación en Anthill con el modelo claude:sonnet, como en las pruebas de AH-11 y AH-12. */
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

/** Un alta de worker para el guion del coordinador. */
const add = (name, brief, extra = {}) => ({
  tool: "anthill",
  arguments: { action: "add", name, brief, ...extra },
});

/**
 * La mención escapada: «\u00xx» corta el nombre en el encargo publicado (la barra no es letra de
 * nombre) y se decodifica al publicar, cuando el worker ya ha leído su guion como JSON.
 */
const menciona = (nombre) =>
  `@${nombre[0]}\\u${nombre.charCodeAt(1).toString(16).padStart(4, "0")}${nombre.slice(2)}`;

/**
 * El guion de un worker: publica ese texto con post_message en su primer turno. Se escribe a mano
 * para que la mención llegue al nivel justo de escapada: el encargo publicado no contiene «@dos» a
 * secas (el tablero no lo contaría como mención del coordinador), y el worker publica «@dos» ya
 * resuelto. Así el enjambre queda con las menciones limpias: cada encargo nombra solo a su worker
 * y cada worker solo a quien sigue.
 */
const guionDe = (texto) => `[{"tool":"post_message","arguments":{"text":"${texto}"}}]`;

/** Las menciones según la pestaña Tablero: de cada mensaje, quién lo escribió y a quién nombra. */
async function mencionesDelTablero(page) {
  return page.evaluate(() => {
    const pares = [];
    for (const row of document.querySelectorAll('[data-testid="anthill-message"]')) {
      const cab = row.querySelector(":scope > div > div.flex.flex-wrap");
      const spans = [...(cab?.querySelectorAll("span") ?? [])].map((span) => span.textContent);
      const cabecera = spans.find((texto) => texto.startsWith("@")) ?? "";
      // Los encargos seguidos del mismo coordinador no repiten la cabecera: en este enjambre los
      // añade todos él, así que su autor es el coordinador.
      const autor = cabecera !== "" ? cabecera.slice(1) : "coordinator";
      const hacia = [...row.querySelectorAll(".md span")]
        .map((span) => span.textContent)
        .filter((texto) => texto.startsWith("@"));
      for (const m of hacia) {
        // Nadie se nombra a sí mismo en el grafo.
        if (autor !== m.slice(1)) pares.push(`${autor}>${m.slice(1)}`);
      }
    }
    return pares;
  });
}

test("el grafo pinta las menciones del tablero y la repetición las recorre", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Un enjambre con tres workers que se nombran en cadena: uno a dos, dos a tres y tres al
  //    coordinador. Sus turnos van en cola por la carpeta compartida (Q18), así que los tres existen
  //    como miembros antes de que el primero publique y las menciones se resuelven bien.
  await modoAnthill(page);
  await say(
    page,
    `orquesta ${JSON.stringify([
      { tool: "anthill", arguments: { action: "title", title: "grafo" } },
      add("uno", `guion ${guionDe(`${menciona("dos")} hola desde uno`)}`),
      add("dos", `guion ${guionDe(`${menciona("tres")} listo desde dos`)}`),
      add("tres", `guion ${guionDe(`${menciona("coordinator")} terminado`)}`),
    ])}`,
  );
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-header")).toContainText("grafo", { timeout: 30_000 });
  await expect(page.getByTestId("anthill-message")).toHaveCount(6, { timeout: 30_000 });
  await expect(page.getByTestId("anthill-tabs-miembros")).toContainText("Miembros 4");

  // 2. Las menciones según la pestaña Tablero: tres encargos que nombran a su worker y la cadena
  //    de los tres. Cada par aparece una vez.
  const pares = await mencionesDelTablero(page);
  expect(pares).toHaveLength(6);
  expect(pares).toContain("uno>dos");
  expect(pares).toContain("dos>tres");
  expect(pares).toContain("tres>coordinator");

  // 3. La pestaña Grafo pinta exactamente esos pares como aristas, con el número de veces de cada
  //    una y ninguna por @all.
  await page.getByTestId("anthill-tabs-grafo").click();
  await expect(page.getByTestId("anthill-graph")).toBeVisible();
  await expect(page.getByTestId("anthill-graph-node")).toHaveCount(4);
  const cuenta = {};
  for (const par of pares) cuenta[par] = (cuenta[par] ?? 0) + 1;
  const aristas = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="anthill-graph-edge"]')].map((edge) => ({
      par: `${edge.dataset.from}>${edge.dataset.to}`,
      veces: edge.textContent.trim(),
      viaAll: edge.dataset.viaAll,
    })),
  );
  expect(aristas.map((arista) => arista.par).sort()).toEqual([...new Set(pares)].sort());
  for (const arista of aristas) {
    expect(arista.veces).toBe(String(cuenta[arista.par]));
    expect(arista.viaAll).toBe("false");
  }

  // 4. En vivo, el deslizador va con la cabeza y el mensaje actual es el último; a mano, Anterior y
  //    Siguiente recorren el tablero y sacan del modo en vivo.
  const slider = page.getByTestId("anthill-replay-slider");
  const linea = page.getByTestId("anthill-graph-message");
  await expect(slider).toHaveValue("6");
  await expect(page.getByTestId("anthill-replay-live")).toHaveAttribute("aria-pressed", "true");
  await expect(linea).toContainText("#6");
  await page.getByRole("button", { name: "Anterior" }).click();
  await expect(slider).toHaveValue("5");
  await expect(page.getByTestId("anthill-replay-live")).toHaveAttribute("aria-pressed", "false");
  await expect(linea).toContainText("#5");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(slider).toHaveValue("6");

  // 5. «Reproducir» arranca desde el principio (el mensaje 1 es el encargo de uno) y recorre los
  //    seis: el deslizador llega a la cabeza y el botón vuelve a «Reproducir». El resto del
  //    recorrido, a 4×, va más ligero.
  const play = page.getByTestId("anthill-replay-play");
  await play.click();
  await expect(play).toHaveAttribute("data-playing", "true");
  await expect(linea).toContainText("#1 @coordinator");
  await page.getByTestId("anthill-graph-speed-4").click();
  await expect(slider).toHaveValue("6", { timeout: 15_000 });
  await expect(play).toHaveAttribute("data-playing", "false");
  await expect(play).toHaveAccessibleName("Reproducir");
  await expect(linea).toContainText("#6");

  // 6. «Al principio» vuelve al primer mensaje y «En vivo» retorna a la cabeza.
  await page.getByRole("button", { name: "Al principio" }).click();
  await expect(slider).toHaveValue("1");
  await expect(linea).toContainText("#1 @coordinator");
  await page.getByTestId("anthill-replay-live").click();
  await expect(page.getByTestId("anthill-replay-live")).toHaveAttribute("aria-pressed", "true");
  await expect(slider).toHaveValue("6");

  // Captura del cierre, con el panel a unos 430 px y sin desbordes.
  const ancho = await panelA(page, 430, "anthill-grafo");
  console.log(`grafo de 3 workers a ${ancho} px`);
  const desbordes = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="anthill-panel"]');
    return panel.scrollWidth > panel.clientWidth + 1 ? ["el panel se desborda en horizontal"] : [];
  });
  expect(desbordes).toEqual([]);
  mkdirSync(capturas, { recursive: true });
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-13-grafo-3-workers.png") });
});

test("con el coordinador y ocho workers el grafo cabe a 360 px y los nombres se leen", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // 1. Un enjambre con un grupo de ocho workers callados: ocho encargos y ningún mensaje más.
  await modoAnthill(page);
  await say(page, `orquesta ${JSON.stringify([add("w", "calla", { n: 8 })])}`);
  await page.getByTestId("toolbar").getByTestId("open-anthill").click();
  await expect(page.getByTestId("anthill-message")).toHaveCount(8, { timeout: 30_000 });
  await expect(page.getByTestId("anthill-tabs-miembros")).toContainText("Miembros 9");
  await page.getByTestId("anthill-tabs-grafo").click();
  await expect(page.getByTestId("anthill-graph-node")).toHaveCount(9);

  // 2. El panel a unos 360 px de ancho: ni un nodo ni una etiqueta se salen del SVG ni del panel,
  //    y las píldoras de los nombres no se solapan.
  const ancho = await panelA(page, 360, "anthill-grafo");
  console.log(`grafo de 9 nodos a ${ancho} px`);
  const medidas = await page.evaluate(() => {
    const svg = document.querySelector('[data-testid="anthill-graph"]');
    const panel = document.querySelector('[data-testid="anthill-panel"]');
    const mal = [];
    if (panel.scrollWidth > panel.clientWidth + 1) mal.push("el panel se desborda en horizontal");
    const dentro = (box, rect, quien) => {
      if (
        box.right > rect.right + 1 ||
        box.left < rect.left - 1 ||
        box.bottom > rect.bottom + 1 ||
        box.top < rect.top - 1
      ) {
        mal.push(quien);
      }
    };
    const cajaSvg = svg.getBoundingClientRect();
    const cajaPanel = panel.getBoundingClientRect();
    for (const elemento of svg.querySelectorAll("*")) {
      const caja = elemento.getBoundingClientRect();
      if (caja.width === 0 || caja.height === 0) continue;
      const nombre = elemento.getAttribute("data-name") ?? elemento.getAttribute("data-from") ?? "";
      dentro(caja, cajaSvg, `${elemento.tagName.toLowerCase()} ${nombre} fuera del SVG`);
      dentro(caja, cajaPanel, `${elemento.tagName.toLowerCase()} ${nombre} fuera del panel`);
    }
    const nodos = [...svg.querySelectorAll('[data-testid="anthill-graph-node"]')];
    const pildoras = nodos.map((nodo) => nodo.querySelector("rect").getBoundingClientRect());
    for (let i = 0; i < pildoras.length; i++) {
      for (let j = i + 1; j < pildoras.length; j++) {
        const a = pildoras[i];
        const b = pildoras[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) {
          mal.push(`las píldoras ${i} y ${j} se solapan`);
        }
      }
    }
    // Los nombres se leen: cada texto cabe dentro de su píldora y dice el nombre del nodo.
    for (const nodo of nodos) {
      const pildora = nodo.querySelector("rect").getBoundingClientRect();
      const texto = nodo.querySelector("text").getBoundingClientRect();
      if (texto.left < pildora.left + 1 || texto.right > pildora.right - 1) {
        mal.push(`el nombre de ${nodo.dataset.name} no cabe en su píldora`);
      }
      if ((nodo.querySelector("text")?.textContent ?? "") !== nodo.dataset.name) {
        mal.push(`el nodo ${nodo.dataset.name} no muestra su nombre`);
      }
    }
    return { mal, nombres: nodos.map((nodo) => nodo.dataset.name).sort() };
  });
  expect(medidas.mal).toEqual([]);
  expect(medidas.nombres).toEqual(["coordinator", "w-1", "w-2", "w-3", "w-4", "w-5", "w-6", "w-7", "w-8"]);
  await expect(page.getByTestId("anthill-graph-edge")).toHaveCount(8);
  for (const seq of [1, 2, 3, 4, 5, 6, 7, 8]) {
    await expect(page.locator(`[data-testid="anthill-graph-edge"][data-to="w-${seq}"]`)).toHaveCount(1);
  }

  // Captura del cierre a 360 px.
  mkdirSync(capturas, { recursive: true });
  await page.waitForTimeout(300);
  await page.getByTestId("anthill-panel").screenshot({ path: join(capturas, "ah-13-grafo-8-workers-360.png") });
});
