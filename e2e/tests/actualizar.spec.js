// H10-04: la versión en Ajustes y qué hace la ventana si el núcleo en marcha es de otra versión.
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect as base, test } from "@playwright/test";
import { Entorno, openSettings } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("Ajustes muestra la versión de la ventana y la del núcleo", async () => {
  const { page } = await entorno.open();
  await openSettings(page, "version");
  await expect(page.getByTestId("versions")).toHaveText(/^AgentForge V2 \d+\.\d+\.\d+, con el núcleo \d+\.\d+\.\d+\.$/);
});

test("un núcleo de otra versión se reinicia desde el aviso", async () => {
  // El «núcleo viejo»: responde que habla otro protocolo y, cuando lo intentan apagar, se va.
  writeFileSync(join(entorno.dir, "ipc-token"), "token-del-nucleo-viejo");
  let conexiones = 0;
  const abiertas = new Set();
  const viejo = createServer((socket) => {
    conexiones += 1;
    abiertas.add(socket);
    createInterface({ input: socket }).on("line", (line) => {
      const { id } = JSON.parse(line);
      const result = {
        type: "error",
        code: "version_mismatch",
        message: "el núcleo usa la versión 1 del protocolo y el cliente la 11",
      };
      socket.write(`${JSON.stringify({ kind: "response", id, result })}\n`);
      // La primera conexión es la ventana; la segunda, `af-core-host --apagar`. Al irse cierra todas,
      // como un núcleo de verdad: mientras quede una abierta, el pipe sigue existiendo.
      if (conexiones >= 2) {
        for (const abierta of abiertas) abierta.destroy();
        viejo.close();
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((done) => viejo.listen(entorno.pipe, done));

  const { page } = await entorno.open("af-app.exe", { conectada: false });
  const aviso = page.getByTestId("core-mismatch");
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText("otra versión");
  await expect(page.getByTestId("core-lost")).toHaveCount(0);
  await page.getByTestId("replace-core").click();
  // Sin el viejo, la ventana arranca el núcleo de su instalación y conecta.
  await expect(page.getByTestId("connection")).toHaveAttribute("data-core-pid", /\d+/, { timeout: 60_000 });
  await expect(aviso).toHaveCount(0);
  expect(conexiones).toBe(2);
});
