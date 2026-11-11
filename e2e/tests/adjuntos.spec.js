// H10-11 y H10-14 (docs/roadmap/h10.md): adjuntar y pegar archivos, contra la ventana real y fake-agent. El
// diálogo nativo se sustituye con AF_E2E_FILES; el arrastre de Windows no se puede simular desde Playwright.
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { Entorno, openConversation, say, openRoots } from "../harness.js";

// Una imagen PNG de 1 × 1 de verdad, para que el navegador la pinte.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP438AAAAQBAYDFKhhdAAAAAElFTkSuQmCC",
  "base64",
);

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

const loaded = (image) => image.evaluate((element) => element.complete && element.naturalWidth > 0);

test("se adjuntan con el botón, la imagen se ve en grande y la CLI recibe el contenido", async () => {
  const carpeta = join(entorno.dir, "capturas");
  mkdirSync(carpeta);
  const fuera = realpathSync.native(carpeta);
  const png = join(fuera, "captura.png");
  writeFileSync(png, PNG);
  const notas = join(fuera, "notas.txt");
  writeFileSync(notas, "hola desde un archivo");
  const binario = join(fuera, "programa.bin");
  writeFileSync(binario, Buffer.from([0x4d, 0x5a, 0, 0x90]));
  const base = entorno.env.bind(entorno);
  entorno.env = (port) => ({ ...base(port), AF_E2E_FILES: [png, notas, binario].join("|") });
  const { page } = await entorno.open();
  await openConversation(page);

  await page.getByTestId("add-files").click();
  const adjuntos = page.getByTestId("attachment");
  await expect(adjuntos).toHaveCount(2);
  await expect(page.getByTestId("attachment-error")).toHaveText(
    "programa.bin no es una imagen, un PDF ni un archivo de texto.",
  );
  await expect(adjuntos.nth(1)).toHaveAttribute("data-kind", "texto");

  // La miniatura: cursor de lupa y la imagen pintada (la CSP deja ver blob:).
  const miniatura = page.getByTestId("attachment-thumb");
  await expect(miniatura).toHaveCSS("cursor", "zoom-in");
  await expect.poll(() => loaded(miniatura.locator("img"))).toBe(true);

  // En grande: se cierra con Escape, pulsando fuera y con su ×.
  const grande = page.getByTestId("attachment-preview");
  await miniatura.click();
  await expect(grande).toBeVisible();
  await expect.poll(() => loaded(page.getByTestId("attachment-preview-image"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(grande).toBeHidden();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await miniatura.click();
  await grande.click({ position: { x: 5, y: 5 } });
  await expect(grande).toBeHidden();
  await miniatura.click();
  await page.getByTestId("attachment-preview-close").click();
  await expect(grande).toBeHidden();

  // La × quita solo ese archivo; volver a añadir no repite la imagen.
  await page.getByRole("button", { name: "Quitar captura.png" }).click();
  await expect(adjuntos).toHaveCount(1);
  await expect(page.getByTestId("attachment-thumb")).toHaveCount(0);
  await page.getByTestId("add-files").click();
  await expect(adjuntos).toHaveCount(2);

  await say(page, "mira");
  await expect(adjuntos).toHaveCount(0);
  const enviado = page.getByTestId("message-user");
  await expect(enviado.getByTestId("message-attachment")).toHaveText(["notas.txt", "captura.png"]);
  const base64 = readFileSync(png).toString("base64").length;
  await expect(page.getByText(`[adjunto image/png ${base64}]`, { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("hola desde un archivo", { exact: false }).first()).toBeVisible();
  // Q22: la carpeta del adjunto entra en la conversación.
  await openRoots(page);
  await expect(page.getByTestId("root-chip").filter({ hasText: fuera })).toHaveCount(1);
});

/** Pega como lo hace WebView2 con una captura de Windows + Mayús + S: un archivo image/png, sin texto. */
function pegar(page, data) {
  return page.getByTestId("composer-input").evaluate((input, { png, texto }) => {
    const datos = new DataTransfer();
    if (png) {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      datos.items.add(new File([bytes], "image.png", { type: "image/png" }));
    }
    if (texto) datos.setData("text/plain", texto);
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: datos, bubbles: true, cancelable: true }));
  }, data);
}

test("una captura se pega con Ctrl + V, se ve, la CLI la recibe y su carpeta no entra", async () => {
  const { page } = await entorno.open();
  await openConversation(page);
  await openRoots(page);
  const carpetas = await page.getByTestId("root-chip").count();

  await pegar(page, { png: PNG.toString("base64") });
  const adjuntos = page.getByTestId("attachment");
  await expect(adjuntos).toHaveCount(1);
  await expect(adjuntos).toHaveAttribute("data-kind", "imagen");
  await expect.poll(() => loaded(page.getByTestId("attachment-thumb").locator("img"))).toBe(true);
  // Lo que traiga texto se pega como texto, aunque venga con su dibujo.
  await pegar(page, { png: PNG.toString("base64"), texto: "A1\tB1" });
  await expect(adjuntos).toHaveCount(1);

  const guardadas = readdirSync(join(entorno.dir, "pegados"));
  expect(guardadas).toHaveLength(1);
  expect(guardadas[0]).toMatch(/^captura-\d{4}-\d{2}-\d{2}-\d{6}\.png$/);

  await say(page, "mira la captura");
  await expect(adjuntos).toHaveCount(0);
  await expect(page.getByTestId("message-user").getByTestId("message-attachment")).toHaveText([
    guardadas[0],
  ]);
  await expect(page.getByText(`[adjunto image/png ${PNG.toString("base64").length}]`, { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  await openRoots(page);
  await expect(page.getByTestId("root-chip")).toHaveCount(carpetas);
});
