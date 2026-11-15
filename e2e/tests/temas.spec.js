// AG-7 (fase 6 del rediseño): tema claro, presets y «Sistema» en la ventana real. Cada preset pasa 4,5:1 con el
// texto del cuerpo, medido en el estilo computado; los colores de la referencia llegan a las variables; la
// terminal cambia con el tema. Con CAPTURAS=1 guarda las capturas en docs/design/capturas/ag7/.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base, test } from "@playwright/test";
import { choose, Entorno, openConversation, openSettings, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const capturas = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "design", "capturas", "ag7");
async function capturar(page, nombre) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(capturas, { recursive: true });
  // Sin el foco en un botón (su tooltip saldría en la captura) y con las transiciones acabadas.
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(700, 400);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(capturas, `${nombre}.png`) });
}

const DARK = ["default", "catppuccin", "dracula", "gruvbox", "monokai", "one-dark-pro", "tokyo-night", "solarized-dark", "vesper"];
const LIGHT = ["default", "catppuccin", "gruvbox", "one-light", "solarized-light"];

/** Un color del tema resuelto, como lo pinta un elemento («rgb(…)»): el CSS compilado acorta los valores. */
const variable = (page, name) =>
  page.evaluate((name) => {
    const probe = document.createElement("div");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, name);

/**
 * El contraste del texto del agente con su fondo, del estilo computado: el color del texto de una respuesta y el
 * de la tarjeta de contenido, y el del texto de la barra lateral con el lienzo.
 */
function bodyContrast(page) {
  return page.evaluate(() => {
    const rgb = (value) => value.match(/[\d.]+/g).map(Number);
    /** El primer fondo opaco de un elemento o de sus padres. */
    const solid = (element) => {
      for (let node = element; node; node = node.parentElement) {
        const [, , , alpha = 1] = rgb(getComputedStyle(node).backgroundColor);
        if (alpha > 0) return getComputedStyle(node).backgroundColor;
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    const lum = (color) => {
      const [r, g, b] = rgb(color).map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const text = document.querySelector('[data-testid="part-text"]');
    const row = document.querySelector('[data-testid="conversation"][aria-current="true"]');
    return {
      body: ratio(getComputedStyle(text).color, solid(text)),
      sidebar: ratio(getComputedStyle(row).color, solid(row)),
    };
  });
}

/** `--background` resuelto, como lo pinta un elemento. */
function background(page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--background)";
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return value;
  });
}

async function conversationDone(page, text) {
  await say(page, text);
  const current = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(current).toHaveAttribute("data-turn", "idle");
}

test("el tema claro aplica los colores y las sombras del claro de la referencia, y se recuerda", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await variable(page, "--background")).toBe("rgb(7, 7, 8)");

  await openSettings(page, "apariencia");
  await page.getByTestId("settings-theme-light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");

  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(250, 250, 250)");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
  for (const [name, value] of [
    ["--foreground", "rgb(10, 10, 12)"],
    ["--primary", "rgb(47, 117, 195)"],
    ["--warning", "rgb(172, 131, 11)"],
    ["--error", "rgb(240, 81, 81)"],
    ["--syntax-keyword", "rgb(0, 119, 170)"],
  ]) {
    expect(await variable(page, name), name).toBe(value);
  }
  // Las sombras del compositor cambian en 200 ms (motion.md): se leen al acabar.
  const shadow = (locator) => () => locator.evaluate((element) => getComputedStyle(element).boxShadow);
  // El canal alfa se guarda en 8 bits: 0,065 se lee 0,067.
  await expect.poll(shadow(page.locator(".composer-shadow").first())).toMatch(/rgba\(10, 10, 12, 0\.06\d\) 0px 0px 0px 5px/);
  await expect.poll(shadow(page.getByTestId("send"))).toContain("rgba(255, 255, 255, 0.32) 0px 1px 0px 0px inset");
  expect((await bodyContrast(page)).body).toBeGreaterThanOrEqual(4.5);
  await capturar(page, "claro");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("af.tema")))).toMatchObject({ mode: "light" });
});

test("cada preset pasa 4,5:1 con el texto del cuerpo, y la terminal cambia con él", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("terminal")).toHaveCount(1);
  const terminalBackground = () =>
    page.locator(".xterm-scrollable-element").first().evaluate((element) => getComputedStyle(element).backgroundColor);

  for (const [mode, ids] of [
    ["dark", DARK],
    ["light", LIGHT],
  ]) {
    await openSettings(page, "apariencia");
    await page.getByTestId(`settings-theme-${mode}`).click();
    for (const id of ids) {
      await choose(page, `settings-preset-${mode}`, id);
      await expect(page.getByTestId(`settings-preset-${mode}`)).toHaveAttribute("aria-label", /: .+/);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // Sin el ratón encima de la fila elegida, que al pasar por ella cambia de fondo.
      await page.mouse.move(900, 400);
      // Las filas de la barra cambian de fondo en 150 ms y el compositor de sombra en 200 (motion.md): se mide al acabar.
      await page.waitForTimeout(400);
      const contrast = await bodyContrast(page);
      expect(contrast.body, `${mode} ${id}`).toBeGreaterThanOrEqual(4.5);
      // La fila elegida de la barra lateral es texto de interfaz: se apunta sin exigirla. Con la derivación de la
      // referencia, Solarized Dark la deja en 4,25:1 (docs/design/README.md, «Temas»).
      test.info().annotations.push({ type: "contraste", description: `${mode} ${id}: cuerpo ${contrast.body.toFixed(2)}, fila elegida ${contrast.sidebar.toFixed(2)}` });
      // La terminal toma el fondo del tema.
      expect(await terminalBackground(), `${mode} ${id}, terminal`).toBe(await background(page));
      if (["dracula", "solarized-light"].includes(id)) await capturar(page, `${mode}-${id}`);
      await openSettings(page, "apariencia");
    }
    await page.keyboard.press("Escape");
  }

  // Un preset deja sus colores en <html>; el predeterminado no deja ninguno.
  await openSettings(page, "apariencia");
  await choose(page, "settings-preset-light", "solarized-light");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--background"))).toBe("#FAF4E5");
  await choose(page, "settings-preset-light", "default");
  expect(await page.evaluate(() => document.documentElement.style.length)).toBe(0);
});

test("con «Sistema», el tema sigue a Windows y cada modo conserva su preset", async () => {
  const { page } = await entorno.open();
  const cdp = await page.context().newCDPSession(page);
  await openSettings(page, "apariencia");
  await choose(page, "settings-preset-dark", "tokyo-night");
  await choose(page, "settings-preset-light", "one-light");
  await page.getByTestId("settings-theme-system").click();

  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await variable(page, "--background")).toBe("rgb(245, 245, 245)");
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await variable(page, "--background")).toBe("rgb(26, 27, 38)");
  await page.keyboard.press("Escape");
});

test("un tema de VS Code se importa y se aplica", async () => {
  const { page } = await entorno.open();
  const temaPath = join(entorno.dir, "mi-tema.json");
  writeFileSync(
    temaPath,
    JSON.stringify({
      name: "Mi tema",
      type: "dark",
      colors: {
        "editor.background": "#101418",
        "editor.foreground": "#e6e6e6",
        "button.background": "#3b82f6",
      },
    }),
  );

  await openSettings(page, "apariencia");
  await page.locator('input[type="file"]').setInputFiles(temaPath);

  const presetDark = page.getByTestId("settings-preset-dark");
  await expect(presetDark).toContainText("Mi tema");

  const bg = await background(page);
  expect(bg).toBe("rgb(16, 20, 24)");
  await page.keyboard.press("Escape");
});

test("un archivo que no es un tema se rechaza", async () => {
  const { page } = await entorno.open();
  const invalidoPath = join(entorno.dir, "invalido.json");
  writeFileSync(invalidoPath, "{}");

  await openSettings(page, "apariencia");
  await page.locator('input[type="file"]').setInputFiles(invalidoPath);

  await expect(page.getByTestId("theme-import-error")).toBeVisible();
  await expect(page.getByTestId("theme-import-error")).toHaveText("El tema no dice su color de fondo o de texto.");
  await page.keyboard.press("Escape");
});

test("un tema importado se borra", async () => {
  const { page } = await entorno.open();
  const temaPath = join(entorno.dir, "mi-tema.json");
  writeFileSync(
    temaPath,
    JSON.stringify({
      name: "Mi tema",
      type: "dark",
      colors: {
        "editor.background": "#101418",
        "editor.foreground": "#e6e6e6",
        "button.background": "#3b82f6",
      },
    }),
  );

  await openSettings(page, "apariencia");
  await page.locator('input[type="file"]').setInputFiles(temaPath);

  const presetDark = page.getByTestId("settings-preset-dark");
  await expect(presetDark).toContainText("Mi tema");
  await expect(page.getByTestId("theme-delete")).toBeVisible();

  await page.getByTestId("theme-delete").click();

  await expect(page.getByTestId("theme-delete")).toHaveCount(0);
  await expect(presetDark).toContainText("Predeterminado");
  await page.keyboard.press("Escape");
});
