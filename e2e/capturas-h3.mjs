// Las capturas de H3, con fake-agent y una carpeta sin datos personales en la ruta.
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Entorno, openConversation, requestClose, say, target, waitDead } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CAPTURAS = resolve(AQUI, "../docs/roadmap/h3-capturas");
mkdirSync(CAPTURAS, { recursive: true });

const entorno = new Entorno();
const demo = join(resolve(target(), ".."), "demo", "proyecto");
mkdirSync(demo, { recursive: true });
const base = entorno.env.bind(entorno);
entorno.env = (port) => ({ ...base(port), AF_E2E_FOLDER: demo });

const ventana = await entorno.open();
const { page } = ventana;
try {
  await openConversation(page);
  await say(page, "bash cargo test -p af-core");
  await page.getByTestId("approval-card").waitFor();
  await page.screenshot({ path: join(CAPTURAS, "tarjeta.png") });
  await page.getByTestId("approval-remember").click();
  await page.screenshot({ path: join(CAPTURAS, "tarjeta-recordar.png") });
  await page.getByTestId("approval-remember-conversation").click();
  await page.getByTestId("approval-card").waitFor({ state: "hidden" });
  await new Promise((done) => setTimeout(done, 1500));

  await say(page, "edit2");
  await page.getByTestId("approval-count").waitFor();
  await page.screenshot({ path: join(CAPTURAS, "lote.png") });
  await page.getByTestId("approval-deny-all").click();
  await new Promise((done) => setTimeout(done, 1500));

  await page.getByTestId("open-settings").click();
  await page.getByTestId("grant-effect").selectOption("deny");
  await page.getByTestId("grant-value").fill("rm *");
  await page.getByTestId("grant-add").click();
  await page.getByTestId("grant-row").nth(1).waitFor();
  await page.screenshot({ path: join(CAPTURAS, "ajustes.png"), fullPage: false });
  await page.getByTestId("close-settings").click();

  await page.getByTestId("mode-select").selectOption("acceso_total");
  await page.getByTestId("full-access-dialog").waitFor();
  await page.screenshot({ path: join(CAPTURAS, "acceso-total.png") });
  await page.getByTestId("full-access-cancel").click();

  requestClose(ventana.child.pid);
  await waitDead(ventana.child.pid);
} finally {
  entorno.dispose();
}
