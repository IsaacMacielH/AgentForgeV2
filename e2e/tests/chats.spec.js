// OC-23: un chat es una conversación sin proyecto, en una carpeta propia que pone el núcleo.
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

/** Empieza un chat desde la barra lateral y espera al compositor. */
async function newChat(page) {
  await page.getByTestId("new-chat").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
}

test("un chat se empieza sin elegir carpeta", async () => {
  const { page } = await entorno.open();
  const chats = page.getByTestId("chats-section");
  await expect(chats.getByTestId("chats-collapse")).toContainText("Chats");
  await expect(chats.getByTestId("conversation")).toHaveCount(0);
  await expect(page.getByTestId("new-chat")).toHaveAccessibleName("Nuevo chat");

  await newChat(page);
  await expect(page.getByTestId("composer-strip")).toContainText("Chat sin proyecto");
  await say(page, "hola");
  const row = chats.getByTestId("conversation");
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("transcript")).toContainText("Turno 1. Recibí: hola");
  await expect(row).toHaveAttribute("data-turn", "idle");
  // Bajo «Chats» y no bajo «Proyectos»: ni su fila ni un proyecto «Chats».
  const projects = page.locator("#sidebar-list");
  await expect(projects.getByTestId("conversation")).toHaveCount(0);
  await expect(projects.getByTestId("project-toggle")).toHaveCount(0);
});

test("un chat no muestra el aviso de Git", async () => {
  const { page } = await entorno.open();
  await newChat(page);
  await expect(page.getByTestId("composer-strip")).toContainText("Chat sin proyecto");
  await expect(page.getByTestId("root-no-git")).toHaveCount(0);
  await expect(page.getByTestId("root-git-init")).toHaveCount(0);
});
