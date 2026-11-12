// AG-6 (fase 5 del rediseño): cada fila de motion.md que aplica a AgentForge tiene su duración y su curva en
// el estilo computado, las entradas y salidas arrancan de verdad, y con «Reducir movimiento» no queda nada.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, openRoots, openSettings, say, startSlowTurn } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const EXPO = "cubic-bezier(0.16, 1, 0.3, 1)";
const ONYX = "cubic-bezier(0.22, 1, 0.36, 1)";
const STANDARD = "cubic-bezier(0.4, 0, 0.2, 1)";

/** Transición y animación computadas del primero que casa con `selector`. */
function timing(page, selector) {
  return page.evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const style = getComputedStyle(element);
    return {
      property: style.transitionProperty,
      duration: style.transitionDuration,
      easing: style.transitionTimingFunction,
      delay: style.transitionDelay,
      animation: style.animationName,
      animationDuration: style.animationDuration,
      animationEasing: style.animationTimingFunction,
      iterations: style.animationIterationCount,
    };
  }, selector);
}

/** Apunta lo que empieza a moverse: animaciones y transiciones, con la clase de quien se mueve. */
async function record(page) {
  await page.evaluate(() => {
    window.__moves = [];
    const who = (target) => `${target.getAttribute("class") ?? ""}`.split(" ")[0];
    window.addEventListener("animationstart", (event) => window.__moves.push(`${who(event.target)}:${event.animationName}`), true);
    window.addEventListener("transitionrun", (event) => window.__moves.push(`${who(event.target)}:${event.propertyName}`), true);
  });
}
const moves = (page) => page.evaluate(() => window.__moves);

test("menús, paneles flotantes, diálogos y tooltips entran y salen con su duración y su curva", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
  await record(page);

  // Menú (`.animate-slideIn`): 150 ms con expo-out, del lado al que abre y desde su disparador.
  await page.getByTestId("mode-select").click();
  const menu = page.getByRole("menu", { name: "Modo de permisos" });
  await expect(menu).toBeVisible();
  expect(await timing(page, '[role="menu"]')).toMatchObject({
    animation: "floating-in",
    animationDuration: "0.15s",
    animationEasing: EXPO,
  });
  const side = await menu.getAttribute("data-side");
  expect(["top", "bottom"]).toContain(side);
  expect(await menu.evaluate((element) => getComputedStyle(element).transformOrigin)).not.toBe("0px 0px");
  expect(await moves(page)).toContain("floating:floating-in");

  // Al cerrar, el menú ya no está, y lo que se ve salir es una copia muda que se va sola.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const ghost = page.locator(".floating[data-leaving]");
  expect(await ghost.count()).toBeLessThanOrEqual(1);
  if (await ghost.count()) {
    expect(await ghost.evaluate((element) => [element.getAttribute("aria-hidden"), element.inert, element.querySelector("[data-testid]")])).toEqual([
      "true",
      true,
      null,
    ]);
    expect(await timing(page, ".floating[data-leaving]")).toMatchObject({ animation: "floating-out", animationDuration: "0.15s", animationEasing: EXPO });
  }
  await expect.poll(() => moves(page)).toContain("floating:floating-out");
  await expect(ghost).toHaveCount(0, { timeout: 2_000 });
  await expect(page.getByTestId("mode-select")).toBeFocused();

  // Panel flotante (las carpetas del entorno): igual que los menús.
  await openRoots(page);
  expect(await timing(page, '[data-testid="roots"]')).toMatchObject({ animation: "floating-in", animationDuration: "0.15s", animationEasing: EXPO });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("roots")).toHaveCount(0);

  // Tooltip: `fade-in`, 200 ms ease-in-out.
  await page.getByTestId("toggle-sidebar").hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toBeVisible();
  expect(await timing(page, '[role="tooltip"]')).toMatchObject({
    animation: "fade-in",
    animationDuration: "0.2s",
    animationEasing: "ease-in-out",
  });
  await page.mouse.move(700, 400);
  await expect(tip).toHaveCount(0);

  // Diálogo (`modalScaleIn` y `modalFadeIn`): 200 ms con expo-out, el panel con escala de 0,95.
  await page.getByTestId("open-settings").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await timing(page, ".enter-dialog")).toMatchObject({ property: "opacity, scale", duration: "0.2s, 0.2s", easing: `${EXPO}, ${EXPO}` });
  expect(await timing(page, ".enter-scrim")).toMatchObject({ property: "opacity", duration: "0.2s", easing: EXPO });
  expect(await moves(page)).toEqual(expect.arrayContaining(["enter-dialog:scale", "enter-dialog:opacity", "enter-scrim:opacity"]));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("filas, compositor, tarjeta, paneles, interruptor y «trabajando» llevan su transición", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await say(page, "hola");
  await expect(page.locator('[data-testid="conversation"][aria-current="true"]')).toHaveAttribute("data-turn", "idle");

  // Fila de la barra lateral: fondo y sombra en 150 ms con onyx.
  expect(await timing(page, '[data-testid="conversation"]')).toMatchObject({
    property: "background-color, box-shadow",
    duration: "0.15s, 0.15s",
    easing: `${ONYX}, ${ONYX}`,
  });
  // El resto de botones: solo la sombra del foco, 150 ms con la curva por defecto; el color no se anima.
  expect(await timing(page, '[data-testid="open-search"]')).toMatchObject({ property: "box-shadow", duration: "0.15s", easing: STANDARD });
  // Compositor: marco y tarjeta, sombra en 200 ms con onyx; enviar, sombra y fondo en 150 ms.
  expect(await page.locator(".composer-shadow").count()).toBe(2);
  expect(await timing(page, ".composer-shadow")).toMatchObject({ property: "box-shadow", duration: "0.2s", easing: ONYX });
  expect(await timing(page, '[data-testid="send"]')).toMatchObject({
    property: "box-shadow, background-color",
    duration: "0.15s, 0.15s",
    easing: `${ONYX}, ${ONYX}`,
  });
  // Tarjeta de contenido: márgenes en 500 ms con expo-out.
  expect(await timing(page, "main")).toMatchObject({ property: "margin-left, margin-right", duration: "0.5s, 0.5s", easing: `${EXPO}, ${EXPO}` });
  // Chevron de plegado: `all` en 200 ms con la curva por defecto.
  expect(await timing(page, ".chevron")).toMatchObject({ property: "all", duration: "0.2s", easing: STANDARD });

  // Un panel nuevo del lienzo entra en 400 ms con expo-out; el chat, que ya estaba, no.
  await record(page);
  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("leaf")).toHaveCount(2);
  expect(await page.locator(".enter-panel").count()).toBe(1);
  expect(await timing(page, ".enter-panel")).toMatchObject({ property: "opacity, transform", duration: "0.4s, 0.4s", easing: `${EXPO}, ${EXPO}` });
  expect(await moves(page)).toEqual(expect.arrayContaining(["relative:opacity", "relative:transform"]));
  expect(await page.locator('[data-testid="leaf"]:not(.enter-panel)').count()).toBe(1);

  // Interruptor: colores en 200 ms ease-in-out.
  await openSettings(page, "apariencia");
  expect(await timing(page, '[data-testid="settings-reduce-motion"]')).toMatchObject({
    property: "background-color, box-shadow",
    duration: "0.2s, 0.15s",
    easing: `ease-in-out, ${STANDARD}`,
  });
  await page.keyboard.press("Escape");

  // «Trabajando»: el brillo recorre el texto, 1,9 s lineal y sin fin.
  await startSlowTurn(page, entorno);
  await expect(page.locator(".shimmer").first()).toBeVisible();
  expect(await timing(page, ".shimmer")).toMatchObject({ animation: "shimmer-text", animationDuration: "1.9s", animationEasing: "linear", iterations: "infinite" });
  // El punto de una conversación en curso late (`pulse`, 2 s).
  expect(await timing(page, '[data-testid="conversation"][data-attention="working"] .animate-pulse')).toMatchObject({
    animation: "pulse",
    animationDuration: "2s",
    animationEasing: "cubic-bezier(0.4, 0, 0.6, 1)",
  });
  await page.getByTestId("stop").click();
});

test("los avisos entran, salen y se recolocan con su duración y su curva", async () => {
  const { page } = await entorno.open();
  // La ventana aún no lanza avisos: se mide el estilo de sus clases (el ciclo lo prueba Vitest).
  const toast = await page.evaluate(() => {
    const slot = document.createElement("div");
    slot.className = "toast-slot";
    slot.innerHTML = '<div><div class="toast">Aviso</div></div>';
    document.body.append(slot);
    const read = (element) => {
      const style = getComputedStyle(element);
      return [style.transitionProperty, style.transitionDuration, style.transitionTimingFunction];
    };
    const result = { slot: read(slot), toast: read(slot.querySelector(".toast")) };
    slot.remove();
    return result;
  });
  expect(toast.slot).toEqual(["grid-template-rows", "0.15s", EXPO]);
  expect(toast.toast).toEqual(["opacity, transform", "0.3s, 0.3s", `${EXPO}, ${EXPO}`]);
});

test("con «Reducir movimiento» no queda ninguna animación ni transición", async () => {
  const { page } = await entorno.open();
  await openConversation(page);

  // El ajuste, en Ajustes → Apariencia.
  await openSettings(page, "apariencia");
  const toggle = page.getByTestId("settings-reduce-motion");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  expect(await page.evaluate(() => localStorage.getItem("af.movimiento"))).toBe("reduce");
  await page.keyboard.press("Escape");

  await record(page);
  await page.getByTestId("mode-select").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".floating[data-leaving]")).toHaveCount(0);
  await page.getByTestId("toggle-sidebar").click();
  await page.getByTestId("toggle-sidebar").click();
  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("leaf")).toHaveCount(2);
  await startSlowTurn(page, entorno);
  await expect(page.locator(".shimmer").first()).toBeVisible();

  expect(await moves(page)).toEqual([]);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  for (const selector of ['[data-testid="conversation"]', "main", ".composer-shadow", ".enter-panel", '[data-testid="send"], [data-testid="stop"]']) {
    expect(await timing(page, selector), selector).toMatchObject({ duration: "0s", animation: "none" });
  }
  // La línea del divisor solo cambia de opacidad, en 150 ms y lineal.
  expect(await timing(page, ".sash-line")).toMatchObject({ property: "opacity", duration: "0.15s", easing: "linear" });
  await page.getByTestId("stop").click();

  // Se recuerda al volver a abrir.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
});

test("si Windows pide menos movimiento, se reduce sin tocar el ajuste", async () => {
  const { page } = await entorno.open();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await openSettings(page, "apariencia");
  const toggle = page.getByTestId("settings-reduce-motion");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toBeDisabled();
  await page.keyboard.press("Escape");

  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
});
