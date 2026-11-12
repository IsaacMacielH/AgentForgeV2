// AG-7 (fase 6 del rediseño): cada atajo del registro (ui/src/shortcuts.ts) hace lo suyo en la ventana real, sale
// en Ajustes → Atajos y en el tooltip o el menú de su botón. Ctrl+Mayús+J lo prueba inbox.spec.js.
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const rows = (page) => page.getByTestId("conversation-row");
const rowOf = (page, title) => rows(page).filter({ hasText: title });
const current = (page) => page.locator('[data-testid="conversation"][aria-current="true"]');

async function conversationDone(page, text) {
  await say(page, text);
  await expect(current(page)).toContainText(text);
  await expect(current(page)).toHaveAttribute("data-turn", "idle");
}

/** Dos conversaciones del mismo proyecto, «uno» y «dos»; la actual es «dos». */
async function two(page) {
  await openConversation(page);
  await conversationDone(page, "uno");
  await page.getByRole("heading", { name: "proyecto" }).hover();
  await page.getByTestId("project-new").click();
  await expect(current(page)).toContainText("Nueva conversación");
  await conversationDone(page, "dos");
}

/** Saca el foco del campo de escribir, a un sitio neutro de la franja. */
async function blur(page) {
  await page.getByTestId("toolbar").click({ position: { x: 700, y: 20 } });
}

test("Ajustes → Atajos enseña todo el registro, por grupos, y se filtra", async () => {
  const { page } = await entorno.open();
  await page.keyboard.press("Control+?");
  await expect(page.getByTestId("settings-atajos")).toBeVisible();
  const list = page.getByTestId("shortcut-row");
  await expect(list).toHaveCount(19);
  for (const group of ["Navegación", "Conversación", "Distribución"]) {
    await expect(page.getByTestId("settings-atajos").getByRole("heading", { name: group })).toBeVisible();
  }
  await expect(page.locator('[data-shortcut="commands"]')).toContainText("Ctrl + Mayús + P");
  await expect(page.locator('[data-shortcut="new-conversation"] kbd')).toHaveText(["Ctrl + N", "Ctrl + Mayús + O", "Ctrl + Mayús + L"]);

  await page.getByTestId("shortcuts-search").fill("atras");
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("Alt + ←");
  await page.getByTestId("shortcuts-search").fill("mayús + p");
  await expect(list).toHaveCount(2);
  await page.getByTestId("shortcuts-search").fill("nada de nada");
  await expect(page.getByTestId("shortcuts-empty")).toBeVisible();
  await page.keyboard.press("Escape");

  // Ctrl + , abre Ajustes en su primera sección.
  await page.keyboard.press("Control+,");
  await expect(page.getByTestId("settings-permisos")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("los atajos de navegación: buscar, archivos, comandos, nueva, atrás, adelante, anterior y siguiente", async () => {
  const { page } = await entorno.open();
  await two(page);
  await blur(page);

  // Ctrl+K, Ctrl+P y Ctrl+Mayús+P abren el buscador en su modo, y abierto cambian de modo.
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("search-mode")).toContainText("Conversaciones");
  await page.keyboard.press("Control+p");
  await expect(page.getByTestId("search-mode")).toContainText("Archivos");
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByTestId("search-mode")).toContainText("Comandos");
  await expect(page.getByTestId("search-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+p");
  await expect(page.getByTestId("search-mode")).toContainText("Archivos");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByTestId("search-mode")).toContainText("Comandos");
  // En Comandos, cada uno con su atajo del registro.
  await expect(page.getByTestId("search-result").filter({ hasText: "Ajustes" }).first()).toContainText("Ctrl + ,");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("search-input")).toHaveCount(0);

  // Alt+↑ y Alt+↓ recorren la barra lateral tal como se ve, en el orden de sus filas.
  const order = await page.locator('#sidebar [data-testid="conversation"]').allTextContents();
  const dosFirst = order.findIndex((text) => text.includes("dos")) < order.findIndex((text) => text.includes("uno"));
  await page.keyboard.press(dosFirst ? "Alt+ArrowDown" : "Alt+ArrowUp");
  await expect(current(page)).toContainText("uno");
  await page.keyboard.press(dosFirst ? "Alt+ArrowUp" : "Alt+ArrowDown");
  await expect(current(page)).toContainText("dos");
  // Desde la última, Alt+↓ no hace nada.
  await page.keyboard.press(dosFirst ? "Alt+ArrowDown" : "Alt+ArrowUp");
  await page.keyboard.press(dosFirst ? "Alt+ArrowDown" : "Alt+ArrowUp");
  await expect(current(page)).toContainText("uno");
  await page.keyboard.press(dosFirst ? "Alt+ArrowUp" : "Alt+ArrowDown");
  await expect(current(page)).toContainText("dos");

  // Ctrl+[ y Ctrl+] como Alt+← y Alt+→ (en un teclado español, Ctrl+[ es AltGr; aquí se pulsa como en el de EE. UU.).
  await page.keyboard.press("Control+BracketLeft");
  await expect(current(page)).toContainText("uno");
  await page.keyboard.press("Control+BracketRight");
  await expect(current(page)).toContainText("dos");

  // Ctrl+N: con un proyecto ya abierto, pregunta dónde (Ctrl+Mayús+O y Ctrl+Mayús+L igual).
  await page.keyboard.press("Control+n");
  await expect(page.getByTestId("project-choice").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await rowOf(page, "dos").getByTestId("conversation").click();
  await blur(page);
  await page.keyboard.press("Control+Shift+O");
  await expect(page.getByTestId("project-choice").first()).toBeVisible();
});

test("los atajos de la conversación: escribir, agente, proyecto, entorno, fijar y archivar", async () => {
  const { page } = await entorno.open();
  await two(page);
  const input = page.getByTestId("composer-input");

  await blur(page);
  await expect(input).not.toBeFocused();
  await page.keyboard.press("Control+l");
  await expect(input).toBeFocused();
  await blur(page);
  await page.keyboard.press("Control+i");
  await expect(input).toBeFocused();

  // Los selectores del compositor, también desde el campo de escribir.
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("agent-search")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-search")).toHaveCount(0);
  await page.keyboard.press("Control+;");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Control+.");
  await expect(page.getByTestId("roots")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("roots")).toHaveCount(0);

  // Alt+Mayús+P fija la conversación abierta y vuelve a desfijarla; su menú enseña el atajo.
  await page.keyboard.press("Alt+Shift+P");
  await expect(rowOf(page, "dos").getByTestId("pinned-mark")).toBeVisible();
  await rowOf(page, "dos").hover();
  await rowOf(page, "dos").getByTestId("conversation-options").click();
  await expect(page.getByTestId("conversation-pin-menu-item")).toContainText("Alt + Mayús + P");
  await expect(page.getByTestId("conversation-archive-menu-item")).toContainText("Ctrl + Alt + A");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+Shift+P");
  await expect(rowOf(page, "dos").getByTestId("pinned-mark")).toHaveCount(0);

  // El menú de otra conversación no enseña los atajos: actúan sobre la abierta.
  await rowOf(page, "uno").hover();
  await rowOf(page, "uno").getByTestId("conversation-options").click();
  await expect(page.getByTestId("conversation-archive-menu-item")).not.toContainText("Ctrl");
  await page.keyboard.press("Escape");

  // Ctrl+Alt+A archiva la abierta y pasa a otra.
  await page.keyboard.press("Control+Alt+A");
  await expect(rowOf(page, "dos")).toHaveCount(0);
  await expect(current(page)).toContainText("uno");
});

test("los atajos de distribución: barra lateral y terminal; dentro de la terminal, sus teclas son suyas", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  await blur(page);

  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toBeVisible();

  // Ctrl+J abre una terminal, como en la referencia, y Ctrl+` otra.
  await page.keyboard.press("Control+j");
  await expect(page.getByTestId("terminal")).toHaveCount(1);
  await blur(page);
  await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("terminal")).toHaveCount(2);
  // La segunda es la pestaña activa: la primera está oculta.
  await page.locator(".xterm:visible").first().click();
  // Ctrl+L limpia la terminal, no salta al compositor; Ctrl+B sigue plegando la barra.
  await page.keyboard.press("Control+l");
  await expect(page.getByTestId("composer-input")).not.toBeFocused();
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("new-conversation")).toHaveCount(0);
  await page.keyboard.press("Control+b");
});

test("los botones dicen su atajo en el tooltip", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await conversationDone(page, "hola");
  const tip = page.getByRole("tooltip");
  for (const [id, keys] of [
    ["toggle-sidebar", "Ctrl + B"],
    ["open-search", "Ctrl + K"],
    ["open-settings", "Ctrl + ,"],
    ["agent-picker", "Ctrl + /"],
    ["open-terminal", "Ctrl + J"],
  ]) {
    await page.mouse.move(700, 500);
    await expect(tip).toHaveCount(0);
    await page.getByTestId(id).hover();
    await expect(tip, id).toContainText(keys);
  }
});
