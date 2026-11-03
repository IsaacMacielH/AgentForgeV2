// H10-05: los errores más comunes dicen qué hacer y ofrecen su botón. El núcleo caído ya lo prueba
// aceptacion.spec.js («Arrancar el núcleo»).
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, say } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

/** Cambia variables del entorno de la ventana y del núcleo antes de abrirla. */
function con(variables) {
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => ({ ...base(port), ...variables });
}

async function conversacion(page) {
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
}

const problema = (page) => page.getByTestId("turn-problem");
const boton = (page) => page.getByTestId("turn-problem-action");

test("sin sesión: dice qué ejecutar y abre una terminal", async () => {
  const { page } = await entorno.open();
  await conversacion(page);
  await say(page, "auth-error");
  await expect(problema(page)).toContainText("Inicia sesión en una terminal con: claude auth login");
  await expect(boton(page)).toHaveText("Abrir terminal");
  // Una vez en el hilo, como error, y sin repetir el aviso del proveedor (H9.5-03).
  await expect(page.getByTestId("turn-error")).toHaveCount(1);
  await expect(page.getByTestId("part-text")).toHaveCount(0);
  await expect(page.getByTestId("provider-notice")).toHaveCount(0);
  await boton(page).click();
  await expect(page.locator('[data-testid="panel-tab"][data-kind="terminal"]')).toHaveCount(1, { timeout: 60_000 });
});

test("límite de uso: dice que esperes o cambies de agente, y abre Ajustes", async () => {
  const { page } = await entorno.open();
  await conversacion(page);
  await say(page, "usage-limit");
  await expect(problema(page)).toContainText("Espera a que se reinicie el límite de uso");
  await expect(problema(page)).toContainText("elige otro agente");
  await expect(boton(page)).toHaveText("Abrir Ajustes");
  await boton(page).click();
  await expect(page.getByTestId("settings")).toBeVisible();
});

test("un fallo cualquiera se reintenta con el mismo mensaje", async () => {
  const { page } = await entorno.open();
  await conversacion(page);
  await say(page, "crash");
  await expect(problema(page)).toContainText("Vuelve a intentarlo");
  await expect(boton(page)).toHaveText("Reintentar");
  await boton(page).click();
  await expect(page.getByTestId("message-user")).toHaveCount(2);
  await expect(page.getByTestId("message-user").last()).toContainText("crash");
});

test("una CLI que no está: el fallo dice qué hacer", async () => {
  con({ AF_CLAUDE: join(entorno.dir, "no-existe", "claude.exe") });
  const { page } = await entorno.open();
  await conversacion(page);
  await say(page, "hola");
  await expect(problema(page)).toBeVisible();
  // La causa, y después un paso siguiente.
  await expect(problema(page)).toContainText(/\. \S/);
  await expect(boton(page)).toBeVisible();
});

test("una carpeta que no existe: dice qué hacer", async () => {
  con({ AF_E2E_FOLDER: join(entorno.dir, "no-existe") });
  const { page } = await entorno.open();
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("command-error")).toContainText(
    "Elige una carpeta que exista y en la que puedas escribir.",
  );
});
